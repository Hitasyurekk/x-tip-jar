#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::testutils::storage::Persistent as _;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Env, IntoVal,
};

struct Ctx<'a> {
    env: Env,
    jar: TipJarClient<'a>,
    token: Address,
    owner: Address,
    tipper: Address,
}

fn setup<'a>() -> Ctx<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token = sac.address();
    let tipper = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&tipper, &1_000_000);
    let jar = TipJarClient::new(&env, &env.register(TipJar, ()));
    Ctx {
        owner: Address::generate(&env),
        env,
        jar,
        token,
        tipper,
    }
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

fn bal(c: &Ctx, who: &Address) -> i128 {
    TokenClient::new(&c.env, &c.token).balance(who)
}

#[test]
fn happy_path_no_split_goal_and_event() {
    let c = setup();
    let h = s(&c.env, "alice");
    c.jar
        .register(&c.owner, &h, &1000, &c.token, &Vec::new(&c.env));
    c.jar
        .tip(&c.tipper, &h, &c.token, &250, &s(&c.env, "gm"));
    // events() holds the last invocation only, so check it right after tip
    assert_eq!(c.env.events().all().filter_by_contract(&c.jar.address).events().len(), 1);
    assert_eq!(bal(&c, &c.owner), 250);
    assert_eq!(bal(&c, &c.tipper), 1_000_000 - 250);
    assert_eq!(bal(&c, &c.jar.address), 0, "contract never holds funds");
    let info = c.jar.get_creator(&h);
    assert_eq!(info.raised, 250);
    assert_eq!(info.tip_count, 1);
    let p = c.jar.goal_progress(&h);
    assert_eq!((p.goal, p.raised, p.percent_bps), (1000, 250, 2500));
}

#[test]
fn split_rounding_remainder_goes_to_creator() {
    let c = setup();
    let a = Address::generate(&c.env);
    let b = Address::generate(&c.env);
    let h = s(&c.env, "bob");
    // 3333 / 3333 / 3334 bps over 101 units: 33 / 33 / 33, dust 2 -> owner
    let splits = vec![
        &c.env,
        Split { recipient: a.clone(), bps: 3333 },
        Split { recipient: b.clone(), bps: 3333 },
        Split { recipient: c.owner.clone(), bps: 3334 },
    ];
    c.jar.register(&c.owner, &h, &0, &c.token, &splits);
    c.jar.tip(&c.tipper, &h, &c.token, &101, &s(&c.env, ""));
    assert_eq!(bal(&c, &a), 33);
    assert_eq!(bal(&c, &b), 33);
    assert_eq!(bal(&c, &c.owner), 35);
    assert_eq!(bal(&c, &a) + bal(&c, &b) + bal(&c, &c.owner), 101);
}

#[test]
fn bad_split_sums_rejected() {
    let c = setup();
    let a = Address::generate(&c.env);
    let h = s(&c.env, "carol");
    let under = vec![&c.env, Split { recipient: a.clone(), bps: 9999 }];
    assert_eq!(
        c.jar.try_register(&c.owner, &h, &0, &c.token, &under),
        Err(Ok(Error::InvalidSplits))
    );
    let over = vec![
        &c.env,
        Split { recipient: a.clone(), bps: 6000 },
        Split { recipient: c.owner.clone(), bps: 6000 },
    ];
    assert_eq!(
        c.jar.try_register(&c.owner, &h, &0, &c.token, &over),
        Err(Ok(Error::InvalidSplits))
    );
    let zero = vec![
        &c.env,
        Split { recipient: a, bps: 0 },
        Split { recipient: c.owner.clone(), bps: 10000 },
    ];
    assert_eq!(
        c.jar.try_register(&c.owner, &h, &0, &c.token, &zero),
        Err(Ok(Error::InvalidSplits))
    );
}

#[test]
fn zero_and_negative_amount_rejected() {
    let c = setup();
    let h = s(&c.env, "dave");
    c.jar.register(&c.owner, &h, &0, &c.token, &Vec::new(&c.env));
    for amt in [0i128, -5] {
        assert_eq!(
            c.jar.try_tip(&c.tipper, &h, &c.token, &amt, &s(&c.env, "x")),
            Err(Ok(Error::InvalidAmount))
        );
    }
}

#[test]
fn message_cap_enforced() {
    let c = setup();
    let h = s(&c.env, "erin");
    c.jar.register(&c.owner, &h, &0, &c.token, &Vec::new(&c.env));
    let ok = std::string::String::from_utf8(std::vec![b'a'; MAX_MESSAGE_LEN as usize]).unwrap();
    let long =
        std::string::String::from_utf8(std::vec![b'a'; MAX_MESSAGE_LEN as usize + 1]).unwrap();
    c.jar.tip(&c.tipper, &h, &c.token, &1, &s(&c.env, &ok));
    assert_eq!(
        c.jar.try_tip(&c.tipper, &h, &c.token, &1, &s(&c.env, &long)),
        Err(Ok(Error::MessageTooLong))
    );
}

#[test]
fn unknown_handle_and_duplicate_and_bad_handle() {
    let c = setup();
    assert_eq!(
        c.jar.try_tip(&c.tipper, &s(&c.env, "nobody"), &c.token, &1, &s(&c.env, "")),
        Err(Ok(Error::UnknownHandle))
    );
    assert_eq!(
        c.jar.try_get_creator(&s(&c.env, "nobody")),
        Err(Ok(Error::UnknownHandle))
    );
    let h = s(&c.env, "frank");
    c.jar.register(&c.owner, &h, &0, &c.token, &Vec::new(&c.env));
    assert_eq!(
        c.jar.try_register(&c.owner, &h, &0, &c.token, &Vec::new(&c.env)),
        Err(Ok(Error::AlreadyRegistered))
    );
    for bad in ["", "Upper", "has space", "waytoolonghandle_x"] {
        assert_eq!(
            c.jar
                .try_register(&c.owner, &s(&c.env, bad), &0, &c.token, &Vec::new(&c.env)),
            Err(Ok(Error::InvalidHandle)),
            "{bad}"
        );
    }
}

#[test]
fn tip_requires_tipper_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    let tipper = Address::generate(&env);
    let owner = Address::generate(&env);
    let jar = TipJarClient::new(&env, &env.register(TipJar, ()));
    let h = s(&env, "gina");
    env.mock_auths(&[MockAuth {
        address: &owner,
        invoke: &MockAuthInvoke {
            contract: &jar.address,
            fn_name: "register",
            args: (&owner, &h, 0i128, &token, Vec::<Split>::new(&env)).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    jar.register(&owner, &h, &0, &token, &Vec::new(&env));
    // No auth mocked for the tipper: must fail.
    env.mock_auths(&[]);
    assert!(jar
        .try_tip(&tipper, &h, &token, &10, &s(&env, "hi"))
        .is_err());
    assert_eq!(jar.get_creator(&h).tip_count, 0);
}

#[test]
fn register_requires_owner_auth() {
    let env = Env::default();
    let token = Address::generate(&env);
    let owner = Address::generate(&env);
    let jar = TipJarClient::new(&env, &env.register(TipJar, ()));
    assert!(jar
        .try_register(&owner, &s(&env, "hank"), &0, &token, &Vec::new(&env))
        .is_err());
}

#[test]
fn goal_progress_caps_and_ignores_other_tokens() {
    let c = setup();
    let h = s(&c.env, "ivy");
    c.jar.register(&c.owner, &h, &100, &c.token, &Vec::new(&c.env));
    c.jar.tip(&c.tipper, &h, &c.token, &300, &s(&c.env, ""));
    assert_eq!(c.jar.goal_progress(&h).percent_bps, 10_000);
    // a second token does not count toward the goal
    let admin2 = Address::generate(&c.env);
    let t2 = c.env.register_stellar_asset_contract_v2(admin2).address();
    StellarAssetClient::new(&c.env, &t2).mint(&c.tipper, &50);
    c.jar.tip(&c.tipper, &h, &t2, &50, &s(&c.env, ""));
    let info = c.jar.get_creator(&h);
    assert_eq!((info.raised, info.tip_count), (300, 2));
}

#[test]
fn creator_storage_ttl_is_extended_on_register_and_tip() {
    let c = setup();
    let h = s(&c.env, "ttl");
    c.jar.register(&c.owner, &h, &0, &c.token, &Vec::new(&c.env));
    let key = DataKey::Creator(h.clone());
    let ttl = |c: &Ctx| c.env.as_contract(&c.jar.address, || c.env.storage().persistent().get_ttl(&key));
    assert_eq!(ttl(&c), TTL_EXTEND_TO);
    // age the entry below the threshold, a tip must bump it back
    c.env.ledger().with_mut(|l| l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 10);
    assert!(ttl(&c) < TTL_THRESHOLD);
    c.jar.tip(&c.tipper, &h, &c.token, &1, &s(&c.env, ""));
    assert_eq!(ttl(&c), TTL_EXTEND_TO);
}
