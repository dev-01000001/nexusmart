#![allow(dead_code)]

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};

use nexusmart_payment::auth::{GrpcAuth, JWT_ISSUER};
use nexusmart_payment::config::Config;

const USER_KID: &str = "it-user-1";
const USER_SEED: [u8; 32] = [0x31; 32];

const SERVICE_SEEDS: &[(&str, [u8; 32])] = &[
    ("order-service", [0x41; 32]),
    ("payment-service", [0x42; 32]),
    ("product-service", [0x43; 32]),
    ("shipping-service", [0x44; 32]),
    ("notification-service", [0x45; 32]),
    ("promotion-service", [0x46; 32]),
    ("user-service", [0x47; 32]),
    ("cart-service", [0x48; 32]),
    ("chat-service", [0x49; 32]),
    ("gateway", [0x4A; 32]),
];

fn jwks_from_seeds(entries: &[(&str, [u8; 32])]) -> String {
    let keys: Vec<Value> = entries
        .iter()
        .map(|(kid, seed)| {
            let sk = SigningKey::from_bytes(seed);
            let x = URL_SAFE_NO_PAD.encode(sk.verifying_key().to_bytes());
            json!({
                "kty": "OKP",
                "crv": "Ed25519",
                "alg": "EdDSA",
                "use": "sig",
                "kid": kid,
                "x": x,
            })
        })
        .collect();
    json!({ "keys": keys }).to_string()
}

fn service_seed(service_name: &str) -> [u8; 32] {
    SERVICE_SEEDS
        .iter()
        .find(|(name, _)| *name == service_name)
        .map(|(_, seed)| *seed)
        .unwrap_or_else(|| panic!("unknown integration-test service '{service_name}'"))
}

pub fn test_user_jwks() -> String {
    jwks_from_seeds(&[(USER_KID, USER_SEED)])
}

pub fn test_service_jwks() -> String {
    jwks_from_seeds(SERVICE_SEEDS)
}

pub fn test_payment_private_key() -> String {
    URL_SAFE_NO_PAD.encode(service_seed("payment-service"))
}

pub fn apply_test_auth_config(cfg: &mut Config) {
    cfg.user_jwt_public_jwks = test_user_jwks();
    cfg.service_public_jwks = test_service_jwks();
    cfg.service_jwt_private_key = test_payment_private_key();
    cfg.allow_dev_keys = false;
}

pub fn test_auth() -> GrpcAuth {
    GrpcAuth::new(&test_user_jwks(), &test_service_jwks(), false).expect("test GrpcAuth")
}

fn sign_eddsa(seed: &[u8; 32], kid: &str, mut claims: Value) -> String {
    if let Some(obj) = claims.as_object_mut() {
        obj.entry("iss").or_insert_with(|| json!(JWT_ISSUER));
    }
    let sk = SigningKey::from_bytes(seed);
    let header = json!({
        "alg": "EdDSA",
        "typ": "JWT",
        "kid": kid,
    });
    let header_b64 = URL_SAFE_NO_PAD.encode(header.to_string());
    let payload_b64 = URL_SAFE_NO_PAD.encode(claims.to_string());
    let signing_input = format!("{header_b64}.{payload_b64}");
    let sig = sk.sign(signing_input.as_bytes());
    format!("{signing_input}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()))
}

pub fn sign_user_jwt(claims: Value) -> String {
    sign_eddsa(&USER_SEED, USER_KID, claims)
}

pub fn sign_service_jwt(service_name: &str, claims: Value) -> String {
    let seed = service_seed(service_name);
    sign_eddsa(&seed, service_name, claims)
}
