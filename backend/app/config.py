import os
from functools import lru_cache
from pathlib import Path
from typing import List

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", encoding="utf-8-sig")


class Settings:
    def __init__(self) -> None:
        self.MAPBOX_ACCESS_TOKEN = os.getenv("MAPBOX_ACCESS_TOKEN", "").strip()
        self.GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
        self.GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-latest").strip() or "gemini-flash-latest"
        self.DATABASE_URL: str = os.getenv(
            "DATABASE_URL",
            "postgresql+psycopg2://suop_user:suop_password@localhost:5432/suop_hospitals",
        )
        self.SQLITE_FALLBACK_PATH: str = os.getenv(
            "SQLITE_FALLBACK_PATH",
            str(BASE_DIR / "hospital_demo.db"),
        )
        self.DEMO_MODE: bool = os.getenv("DEMO_MODE", "true").lower() in ("1", "true", "yes")
        self.SIMULATE_AMBULANCE_MOVEMENT = os.getenv("SIMULATE_AMBULANCE_MOVEMENT", "false").lower() in ("1", "true", "yes")
        self.DEMO_TICK_SECONDS: int = int(os.getenv("DEMO_TICK_SECONDS", "12"))
        self.PENDING_RESERVATION_TTL_SECONDS: int = int(
            os.getenv("PENDING_RESERVATION_TTL_SECONDS", "300")
        )
        self.CONFIRMED_HOLD_TTL_SECONDS: int = int(
            os.getenv("CONFIRMED_HOLD_TTL_SECONDS", "1200")
        )
        self.DEFAULT_AMBULANCE_SPEED_KMH: float = float(
            os.getenv("DEFAULT_AMBULANCE_SPEED_KMH", "24.0")
        )
        self.AVAILABILITY_MAX_AGE_MINUTES = int(os.getenv("AVAILABILITY_MAX_AGE_MINUTES", "60"))
        raw_origins = os.getenv(
            "CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        )
        self.CORS_ORIGINS: List[str] = [
            origin.strip() for origin in raw_origins.split(",") if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
