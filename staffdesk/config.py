from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore", env_ignore_empty=True)

    admin_db_url: str = "postgresql://postgres:local-only@localhost:5432/staffdesk"
    app_db_url: str = "postgresql://staffdesk_app:local-only@localhost:5432/staffdesk"
    mcp_db_url: str = "postgresql://staffdesk_mcp:local-only@localhost:5432/staffdesk"
    mcp_url: str = "http://localhost:8001/mcp"
    jwt_secret: str = "local-development-secret-change-before-hosting"
    # First password of every invented employee. Used only when an account is created.
    demo_password: str = "Nilgiri-demo-2026"
    # A fixed "today" freezes the demo data. Tests use it; by default the app follows the real date.
    demo_today: date | None = None
    models_dir: str = str(ROOT / ".models")

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    ollama_base_url: str = ""
    ollama_model: str = ""
    sarvam_api_key: str = ""
    sarvam_stt_model: str = "saaras:v4"
    sarvam_tts_model: str = "bulbul:v3"
    sarvam_speaker: str = "shubh"

    @field_validator("demo_today", mode="before")
    @classmethod
    def real_date(cls, v):
        return None if v in ("", "real") else v

    def today(self) -> date:
        return self.demo_today or datetime.now(timezone(timedelta(hours=5, minutes=30))).date()  # Indian time


@lru_cache
def settings() -> Settings:
    return Settings()
