#![no_std]
//! SawerAman escrow: a fan locks a tip for an Indonesian creator.
//! The creator claims it by revealing the delivery-proof preimage whose
//! SHA-256 hash was committed at creation, or the fan's agent attests
//! delivery. After the deadline the fan can refund. Funds never sit with
//! a custodian: they sit in this contract on Stellar.
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Bytes, BytesN, Env,
};

#[contracttype]
#[derive(Clone)]
pub struct Tip {
    pub sender: Address,
    pub creator: Address,
    pub amount: i128,
    pub proof_hash: BytesN<32>,
    pub deadline: u64,
    pub state: u32, // 0 open, 1 released, 2 refunded
}

#[contracttype]
pub enum DataKey {
    Agent,
    Token,
    Tip(u64),
    Count,
}

#[contract]
pub struct SawerEscrow;

#[contractimpl]
impl SawerEscrow {
    pub fn init(env: Env, agent: Address, token: Address) {
        if env.storage().instance().has(&DataKey::Agent) {
            panic!("already initialized");
        }
        env.storage().instance().set(&DataKey::Agent, &agent);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Count, &0u64);
    }

    /// Lock `amount` of the escrow token from `sender` for `creator`.
    /// `proof_hash` = SHA-256 of the delivery code only the creator will reveal.
    pub fn create_tip(
        env: Env,
        sender: Address,
        creator: Address,
        amount: i128,
        proof_hash: BytesN<32>,
        ttl_secs: u64,
    ) -> u64 {
        sender.require_auth();
        if amount <= 0 {
            panic!("amount must be positive");
        }
        let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_addr)
            .transfer(&sender, &env.current_contract_address(), &amount);
        let id: u64 = env.storage().instance().get(&DataKey::Count).unwrap();
        let tip = Tip {
            sender,
            creator,
            amount,
            proof_hash,
            deadline: env.ledger().timestamp() + ttl_secs,
            state: 0,
        };
        env.storage().persistent().set(&DataKey::Tip(id), &tip);
        env.storage().instance().set(&DataKey::Count, &(id + 1));
        env.events().publish((symbol_short!("created"), id), tip.amount);
        id
    }

    /// Creator claims by revealing the delivery-proof preimage.
    pub fn claim(env: Env, id: u64, proof: Bytes) {
        let mut tip: Tip = env.storage().persistent().get(&DataKey::Tip(id)).unwrap();
        if tip.state != 0 {
            panic!("tip not open");
        }
        tip.creator.require_auth();
        let hash = env.crypto().sha256(&proof);
        if hash.to_bytes() != tip.proof_hash {
            panic!("bad proof");
        }
        tip.state = 1;
        env.storage().persistent().set(&DataKey::Tip(id), &tip);
        Self::pay(&env, &tip.creator, tip.amount);
        env.events().publish((symbol_short!("claimed"), id), tip.amount);
    }

    /// The verifying agent attests delivery off-chain (e.g. the requested
    /// video/post is live) and releases without the preimage.
    pub fn agent_release(env: Env, id: u64) {
        let agent: Address = env.storage().instance().get(&DataKey::Agent).unwrap();
        agent.require_auth();
        let mut tip: Tip = env.storage().persistent().get(&DataKey::Tip(id)).unwrap();
        if tip.state != 0 {
            panic!("tip not open");
        }
        tip.state = 1;
        env.storage().persistent().set(&DataKey::Tip(id), &tip);
        Self::pay(&env, &tip.creator, tip.amount);
        env.events().publish((symbol_short!("released"), id), tip.amount);
    }

    /// Fan refunds after the deadline if the creator never delivered.
    pub fn refund(env: Env, id: u64) {
        let mut tip: Tip = env.storage().persistent().get(&DataKey::Tip(id)).unwrap();
        if tip.state != 0 {
            panic!("tip not open");
        }
        if env.ledger().timestamp() < tip.deadline {
            panic!("deadline not reached");
        }
        tip.sender.require_auth();
        tip.state = 2;
        env.storage().persistent().set(&DataKey::Tip(id), &tip);
        Self::pay(&env, &tip.sender, tip.amount);
        env.events().publish((symbol_short!("refunded"), id), tip.amount);
    }

    pub fn get_tip(env: Env, id: u64) -> Tip {
        env.storage().persistent().get(&DataKey::Tip(id)).unwrap()
    }

    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Count).unwrap_or(0)
    }

    fn pay(env: &Env, to: &Address, amount: i128) {
        let token_addr: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(env, &token_addr)
            .transfer(&env.current_contract_address(), to, &amount);
    }
}
