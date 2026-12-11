//! AES-256-GCM secret box for encrypting payment gateway credentials at rest (UC-A13).
//! Mirrors `pkg/common/secretbox` key validation semantics (32-byte base64 key, fail-closed in
//! production against missing or `dev-only-` keys, never leaks key or plaintext in errors/Debug).

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;

use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use base64::Engine;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::rand::{SecureRandom, SystemRandom};

use crate::error::{PaymentError, Result};

const DEV_KEY_PREFIX: &str = "dev-only-";

const KNOWN_DEV_KEYS: &[&[u8]] = &[
    b"dev-only-shipping-config-key-32b",
    b"dev-only-bank-account-key-32byte",
    b"dev-only-payment-creds-key-32byt",
    b"dev-only-payment-credentials-32b",
];

/// Returns true when raw key bytes match a known repository development key
/// or start with the reserved `dev-only-` prefix (ASCII case-insensitive).
pub fn is_known_dev_key(raw: &[u8]) -> bool {
    if raw.is_empty() {
        return false;
    }
    if KNOWN_DEV_KEYS.contains(&raw) {
        return true;
    }
    if raw.len() >= DEV_KEY_PREFIX.len()
        && raw[..DEV_KEY_PREFIX.len()].eq_ignore_ascii_case(DEV_KEY_PREFIX.as_bytes())
    {
        return true;
    }
    false
}

/// Decodes a base64-encoded 32-byte AES-256 key (padded or unpadded).
/// Key material is NEVER included in returned error messages.
pub fn decode_base64_key(b64_key: &str, label: &str) -> std::result::Result<[u8; 32], String> {
    let label = if label.trim().is_empty() {
        "encryption key"
    } else {
        label.trim()
    };
    let trimmed = b64_key.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} must not be empty"));
    }
    let decoded = STANDARD
        .decode(trimmed)
        .or_else(|_| STANDARD_NO_PAD.decode(trimmed))
        .map_err(|_| format!("{label} must be valid base64"))?;
    if decoded.len() != 32 {
        return Err(format!(
            "{label} must decode to 32 bytes (AES-256), got {}",
            decoded.len()
        ));
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&decoded);
    Ok(key)
}

/// Validates that `b64_key` decodes to a 32-byte AES-256 key and, when `is_prod` is true,
/// rejects known repository development keys and `dev-only-` prefixed keys.
pub fn validate_key_for_env(
    b64_key: &str,
    is_prod: bool,
    label: &str,
) -> std::result::Result<(), String> {
    let key = decode_base64_key(b64_key, label)?;
    if is_prod && is_known_dev_key(&key) {
        let lbl = if label.trim().is_empty() {
            "encryption key"
        } else {
            label.trim()
        };
        return Err(format!(
            "{lbl} must not use a development key in production"
        ));
    }
    Ok(())
}

/// Masks a credential value showing ONLY the last 4 characters (`••••1a2b`, UTF-8 safe).
/// Values with 4 or fewer characters are fully masked (`••••`) to avoid revealing the secret.
pub fn mask_credential_last4(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("••••{suffix}")
}

/// AES-256-GCM envelope encryptor/decryptor for payment gateway credentials.
#[derive(Clone)]
pub struct SecretBox {
    key: Arc<LessSafeKey>,
    rng: SystemRandom,
}

impl fmt::Debug for SecretBox {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretBox")
            .field("configured", &true)
            .finish()
    }
}

impl SecretBox {
    /// Constructs a `SecretBox` from a base64-encoded 32-byte key.
    pub fn from_base64(b64_key: &str, label: &str) -> std::result::Result<Self, String> {
        let raw = decode_base64_key(b64_key, label)?;
        Self::from_raw_key(&raw)
    }

    /// Constructs a `SecretBox` from raw 32-byte key material.
    pub fn from_raw_key(raw: &[u8; 32]) -> std::result::Result<Self, String> {
        let unbound = UnboundKey::new(&AES_256_GCM, raw)
            .map_err(|_| "failed to initialize AES-256-GCM key".to_string())?;
        Ok(Self {
            key: Arc::new(LessSafeKey::new(unbound)),
            rng: SystemRandom::new(),
        })
    }

    /// Encrypts `plaintext` with a fresh random 12-byte nonce and associated data `aad`.
    /// Returns `(ciphertext_with_tag, nonce_12_bytes)`.
    pub fn encrypt(&self, plaintext: &[u8], aad: &[u8]) -> Result<(Vec<u8>, [u8; NONCE_LEN])> {
        let mut nonce_bytes = [0u8; NONCE_LEN];
        self.rng.fill(&mut nonce_bytes).map_err(|_| {
            PaymentError::Internal(
                "failed to generate random nonce for credential encryption".into(),
            )
        })?;
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);
        let mut in_out = plaintext.to_vec();
        self.key
            .seal_in_place_append_tag(nonce, Aad::from(aad), &mut in_out)
            .map_err(|_| {
                PaymentError::Internal("AES-256-GCM credential encryption failed".into())
            })?;
        Ok((in_out, nonce_bytes))
    }

    /// Decrypts `ciphertext_with_tag` using `nonce` and associated data `aad`.
    /// Never leaks plaintext, key, or ciphertext in errors.
    pub fn decrypt(&self, ciphertext_with_tag: &[u8], nonce: &[u8], aad: &[u8]) -> Result<Vec<u8>> {
        if nonce.len() != NONCE_LEN {
            return Err(PaymentError::Internal(
                "CREDENTIALS_DECRYPT_FAILED: invalid credential nonce length".to_string(),
            ));
        }
        let mut nonce_arr = [0u8; NONCE_LEN];
        nonce_arr.copy_from_slice(nonce);
        let mut in_out = ciphertext_with_tag.to_vec();
        let plaintext = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_arr),
                Aad::from(aad),
                &mut in_out,
            )
            .map_err(|_| {
                PaymentError::Internal(
                    "CREDENTIALS_DECRYPT_FAILED: failed to decrypt payment gateway credentials (wrong PAYMENT_CREDENTIALS_KEY or corrupted ciphertext)"
                        .to_string(),
                )
            })?;
        Ok(plaintext.to_vec())
    }

    /// Encrypts a canonical key-value credential map bound to `method` via AAD.
    pub fn encrypt_credentials_map(
        &self,
        method: &str,
        creds: &BTreeMap<String, String>,
    ) -> Result<(Vec<u8>, [u8; NONCE_LEN])> {
        let aad = method.trim().to_ascii_uppercase();
        let payload = serde_json::to_vec(creds).map_err(|_| {
            PaymentError::Internal("failed to serialize credentials for encryption".into())
        })?;
        self.encrypt(&payload, aad.as_bytes())
    }

    /// Decrypts a canonical key-value credential map bound to `method` via AAD.
    pub fn decrypt_credentials_map(
        &self,
        method: &str,
        ciphertext: &[u8],
        nonce: &[u8],
    ) -> Result<BTreeMap<String, String>> {
        let aad = method.trim().to_ascii_uppercase();
        let plaintext = self.decrypt(ciphertext, nonce, aad.as_bytes())?;
        serde_json::from_slice(&plaintext).map_err(|_| {
            PaymentError::Internal(
                "CREDENTIALS_DECRYPT_FAILED: decrypted credential payload is malformed".to_string(),
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_key_b64(seed_byte: u8) -> String {
        STANDARD.encode([seed_byte; 32])
    }

    #[test]
    fn test_a13_secretbox_roundtrip_distinct_nonces_wrong_key_and_aad_binding() {
        let key_a = test_key_b64(0x41);
        let key_b = test_key_b64(0x42);
        let box_a = SecretBox::from_base64(&key_a, "PAYMENT_CREDENTIALS_KEY").unwrap();
        let box_b = SecretBox::from_base64(&key_b, "PAYMENT_CREDENTIALS_KEY").unwrap();

        let secret_val = "live-payos-super-secret-token-9f8e";
        let mut creds = BTreeMap::new();
        creds.insert("api_key".to_string(), secret_val.to_string());

        let (ct1, n1) = box_a.encrypt_credentials_map("VIETQR", &creds).unwrap();
        let (ct2, n2) = box_a.encrypt_credentials_map("VIETQR", &creds).unwrap();
        assert_ne!(n1, n2, "every write MUST use a fresh random nonce");
        assert_ne!(ct1, ct2, "ciphertexts must differ across random nonces");
        assert!(
            !String::from_utf8_lossy(&ct1).contains(secret_val),
            "ciphertext must not contain plaintext"
        );

        let dec = box_a.decrypt_credentials_map("VIETQR", &ct1, &n1).unwrap();
        assert_eq!(dec.get("api_key").map(String::as_str), Some(secret_val));

        // Wrong key returns clear error without leaking plaintext or key.
        let wrong_err = box_b
            .decrypt_credentials_map("VIETQR", &ct1, &n1)
            .unwrap_err();
        let msg = wrong_err.to_string();
        assert!(msg.contains("CREDENTIALS_DECRYPT_FAILED"), "got: {msg}");
        assert!(!msg.contains(secret_val));
        assert!(!msg.contains(&key_a));
        assert!(!msg.contains(&key_b));

        // Cross-method AAD swap must fail authentication.
        let aad_err = box_a
            .decrypt_credentials_map("ZALOPAY", &ct1, &n1)
            .unwrap_err();
        assert!(aad_err.to_string().contains("CREDENTIALS_DECRYPT_FAILED"));

        // Debug representation must not expose key material.
        let dbg = format!("{box_a:?}");
        assert!(!dbg.contains(&key_a));
        assert!(dbg.contains("SecretBox"));
    }

    #[test]
    fn test_a13_validate_key_for_env_and_mask_last4() {
        let dev_key = STANDARD.encode(b"dev-only-payment-creds-key-32byt");
        let prod_key = test_key_b64(0x7A);

        assert!(validate_key_for_env("", true, "PAYMENT_CREDENTIALS_KEY").is_err());
        assert!(validate_key_for_env(&dev_key, true, "PAYMENT_CREDENTIALS_KEY").is_err());
        assert!(validate_key_for_env(&dev_key, false, "PAYMENT_CREDENTIALS_KEY").is_ok());
        assert!(validate_key_for_env(&prod_key, true, "PAYMENT_CREDENTIALS_KEY").is_ok());
        assert!(validate_key_for_env("not-base64!!!", false, "PAYMENT_CREDENTIALS_KEY").is_err());
        assert!(validate_key_for_env(
            &STANDARD.encode([1u8; 16]),
            false,
            "PAYMENT_CREDENTIALS_KEY"
        )
        .is_err());

        assert_eq!(mask_credential_last4("sk_live_abcdef1a2b"), "••••1a2b");
        assert_eq!(mask_credential_last4("1234"), "••••");
        assert_eq!(mask_credential_last4("12345"), "••••2345");
        assert_eq!(mask_credential_last4("   "), "");
    }
}
