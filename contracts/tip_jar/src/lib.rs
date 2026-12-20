#![no_std]
//! Tip jar for live streamers. The contract never holds funds: `tip` moves the
//! token straight from the tipper to the recipients and emits an event that the
//! OBS overlay reads from Soroban RPC.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

pub const BPS_TOTAL: u32 = 10_000;
pub const MAX_MESSAGE_LEN: u32 = 140;
pub const MAX_HANDLE_LEN: u32 = 15; // X handles are 1..=15 chars
pub const MAX_SPLITS: u32 = 10;
/// Persistent entries live ~30 days after each write/tip (17280 ledgers per day).
pub const TTL_THRESHOLD: u32 = 15 * 17_280;
pub const TTL_EXTEND_TO: u32 = 30 * 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyRegistered = 1,
    UnknownHandle = 2,
    InvalidHandle = 3,
    InvalidSplits = 4,
    InvalidAmount = 5,
    MessageTooLong = 6,
    InvalidGoal = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub recipient: Address,
    pub bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Creator {
    pub owner: Address,
    pub handle: String,
    /// Goal amount in `goal_token` base units; 0 means "no goal".
    pub goal: i128,
    pub goal_token: Address,
    /// Empty = 100% to owner. Otherwise bps must sum to 10000.
    pub splits: Vec<Split>,
    /// Sum of tips received in `goal_token` (other tokens are not counted).
    pub raised: i128,
    pub tip_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GoalProgress {
    pub goal: i128,
    pub raised: i128,
    /// raised / goal in basis points, capped at 10000. 0 when no goal.
    pub percent_bps: u32,
}

#[contracttype]
enum DataKey {
    Creator(String),
}

/// Event fields are mirrored in `web/src/lib/events.ts`. Keep in sync.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tip {
    #[topic]
    pub handle: String,
    pub from: Address,
    pub amount: i128,
    pub token: Address,
    pub message: String,
}

#[contract]
pub struct TipJar;

fn validate_handle(handle: &String) -> Result<(), Error> {
    let len = handle.len();
    if len == 0 || len > MAX_HANDLE_LEN {
        return Err(Error::InvalidHandle);
    }
    let mut buf = [0u8; MAX_HANDLE_LEN as usize];
    handle.copy_into_slice(&mut buf[..len as usize]);
    // lowercase only so the web app can normalise case-insensitive X handles
    for b in &buf[..len as usize] {
        if !(b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_') {
            return Err(Error::InvalidHandle);
        }
    }
    Ok(())
}

fn load(env: &Env, handle: &String) -> Result<Creator, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Creator(handle.clone()))
        .ok_or(Error::UnknownHandle)
}

#[contractimpl]
impl TipJar {
    /// Register a creator. `owner` must authorise. `goal` 0 = no goal.
    pub fn register(
        env: Env,
        owner: Address,
        handle: String,
        goal: i128,
        goal_token: Address,
        splits: Vec<Split>,
    ) -> Result<(), Error> {
        owner.require_auth();
        validate_handle(&handle)?;
        if goal < 0 {
            return Err(Error::InvalidGoal);
        }
        if !splits.is_empty() {
            if splits.len() > MAX_SPLITS {
                return Err(Error::InvalidSplits);
            }
            let mut sum: u32 = 0;
            for s in splits.iter() {
                if s.bps == 0 || s.bps > BPS_TOTAL {
                    return Err(Error::InvalidSplits);
                }
                sum += s.bps;
            }
            if sum != BPS_TOTAL {
                return Err(Error::InvalidSplits);
            }
        }
        let key = DataKey::Creator(handle.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRegistered);
        }
        let creator = Creator {
            owner,
            handle,
            goal,
            goal_token,
            splits,
            raised: 0,
            tip_count: 0,
        };
        env.storage().persistent().set(&key, &creator);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    /// Tip `handle` with `amount` of `token`, paid directly to the recipients.
    pub fn tip(
        env: Env,
        from: Address,
        handle: String,
        token: Address,
        amount: i128,
        message: String,
    ) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if message.len() > MAX_MESSAGE_LEN {
            return Err(Error::MessageTooLong);
        }
        let mut creator = load(&env, &handle)?;
        let client = token::Client::new(&env, &token);

        if creator.splits.is_empty() {
            client.transfer(&from, &creator.owner, &amount);
        } else {
            // Each split gets floor(amount*bps/10000); the rounding remainder
            // goes to the creator (owner) in a separate transfer.
            let mut paid: i128 = 0;
            for s in creator.splits.iter() {
                let share = amount * (s.bps as i128) / (BPS_TOTAL as i128);
                if share > 0 {
                    client.transfer(&from, &s.recipient, &share);
                    paid += share;
                }
            }
            let remainder = amount - paid;
            if remainder > 0 {
                client.transfer(&from, &creator.owner, &remainder);
            }
        }

        if token == creator.goal_token {
            creator.raised += amount;
        }
        creator.tip_count += 1;
        let key = DataKey::Creator(handle.clone());
        env.storage().persistent().set(&key, &creator);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);

        Tip {
            handle,
            from,
            amount,
            token,
            message,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_creator(env: Env, handle: String) -> Result<Creator, Error> {
        load(&env, &handle)
    }

    pub fn goal_progress(env: Env, handle: String) -> Result<GoalProgress, Error> {
        let c = load(&env, &handle)?;
        let percent_bps = if c.goal > 0 {
            let p = c.raised.saturating_mul(BPS_TOTAL as i128) / c.goal;
            if p > BPS_TOTAL as i128 {
                BPS_TOTAL
            } else {
                p as u32
            }
        } else {
            0
        };
        Ok(GoalProgress {
            goal: c.goal,
            raised: c.raised,
            percent_bps,
        })
    }
}

#[cfg(test)]
mod test;
