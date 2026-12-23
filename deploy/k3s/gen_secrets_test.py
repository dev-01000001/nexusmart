import base64
import copy
import unittest

from gen_secrets import build

COMPOSE = {"services": {
    "gateway": {"environment": {"TRUSTED_PROXIES": "172.31.250.0/28", "UNSET": None, "USER_GRPC_ADDR": "user:50051"}},
    "notification": {"environment": {"SMTP_HOST": "smtp.example.com", "SMTP_PASSWORD": "real", "SMS_MODE": "http"}},
    "assistant": {"environment": {"LLM_MODE": "anthropic"}},
    "aiops": {"environment": {
        "AIOPS_DATABASE_URL": "postgres://u:p@postgres:5432/aiops_db", "AIOPS_API_TOKEN": "dev-only-aiops-api-token",
        "ANTHROPIC_API_KEY": "real", "LLM_MODE": "anthropic", "AIOPS_DRY_RUN": "false", "AIOPS_AUTO_REMEDIATE": "true"}},
    "e2e": {"environment": {"X": "1"}},
    "prometheus": {},
}}
TOKEN = "t" * 64


class GenSecretsTest(unittest.TestCase):
    def secrets(self, **kw):
        items = build(copy.deepcopy(COMPOSE), TOKEN, **kw)["items"]
        for i in items:
            i["env"] = {k: base64.b64decode(v).decode() for k, v in i["data"].items()}
        return {i["metadata"]["name"]: i for i in items}

    def test_env_is_kept_and_services_without_env_are_skipped(self):
        s = self.secrets()
        self.assertEqual(set(s), {f"nexusmart-{n}-secret" for n in ("gateway", "notification", "assistant", "aiops")})
        self.assertEqual(s["nexusmart-notification-secret"]["env"]["SMTP_HOST"], "smtp.example.com")
        self.assertEqual(s["nexusmart-notification-secret"]["env"]["SMS_MODE"], "http")
        self.assertEqual(s["nexusmart-gateway-secret"]["env"], {"TRUSTED_PROXIES": "10.42.0.0/16", "USER_GRPC_ADDR": "user-pods:50051"})

    def test_env_decides_whether_aiops_calls_a_real_llm_and_acts_on_its_own(self):
        s = self.secrets()["nexusmart-aiops-secret"]
        env = s["env"]
        self.assertEqual(s["metadata"]["namespace"], "monitoring")
        self.assertEqual((env["LLM_MODE"], env["AIOPS_DRY_RUN"], env["AIOPS_AUTO_REMEDIATE"]), ("anthropic", "false", "true"))
        self.assertEqual(env["AIOPS_API_TOKEN"], TOKEN)
        self.assertIn("@postgres.nexusmart-production:5432/", env["AIOPS_DATABASE_URL"])

    def test_rehearsal_sends_no_real_email_sms_or_llm_call_and_takes_no_action(self):
        s = self.secrets(rehearsal=True)
        mail = s["nexusmart-notification-secret"]["env"]
        self.assertEqual((mail["SMTP_HOST"], mail["SMTP_PASSWORD"], mail["SMS_MODE"]), ("mailpit", "", "mock"))
        self.assertEqual(s["nexusmart-assistant-secret"]["env"]["LLM_MODE"], "mock")
        aiops = s["nexusmart-aiops-secret"]["env"]
        self.assertEqual((aiops["LLM_MODE"], aiops["AIOPS_DRY_RUN"], aiops["AIOPS_AUTO_REMEDIATE"]), ("mock", "true", "false"))

    def test_short_token_is_rejected(self):
        with self.assertRaises(ValueError):
            build(copy.deepcopy(COMPOSE), "short")


if __name__ == "__main__":
    unittest.main()
