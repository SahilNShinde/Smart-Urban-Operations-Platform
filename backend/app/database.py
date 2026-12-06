from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

logger = logging.getLogger("suop.database")


class Base(DeclarativeBase):
    pass


class DatabaseRuntime:
    """Manages SQLAlchemy engine with PostgreSQL+PostGIS primary and SQLite demo fallback."""

    def __init__(self) -> None:
        self.engine: Engine | None = None
        self.SessionLocal: sessionmaker[Session] | None = None
        self.is_postgres: bool = False
        self.is_postgis: bool = False
        self.demo_mode: bool = False
        self.demo_reason: str | None = None
        self.write_lock = threading.RLock()

    def init(self, database_url_override: str | None = None) -> None:
        settings = get_settings()
        target_url = database_url_override or settings.DATABASE_URL

        if target_url.startswith("postgresql"):
            try:
                pg_engine = create_engine(
                    target_url,
                    pool_pre_ping=True,
                    pool_size=10,
                    max_overflow=20,
                    connect_args={"connect_timeout": 3},
                )
                with pg_engine.connect() as conn:
                    conn.execute(text("SELECT 1"))
                    conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
                    conn.commit()
                    postgis_ver = conn.execute(text("SELECT PostGIS_Version()")).scalar()
                    logger.info("Connected to PostgreSQL + PostGIS (%s)", postgis_ver)

                self.engine = pg_engine
                self.SessionLocal = sessionmaker(
                    bind=pg_engine, autoflush=False, autocommit=False, expire_on_commit=False
                )
                self.is_postgres = True
                self.is_postgis = True
                self.demo_mode = settings.DEMO_MODE
                self.demo_reason = (
                    "Simulated telemetry enabled via DEMO_MODE=true" if settings.DEMO_MODE else None
                )
                return
            except Exception:
                if settings.PRODUCTION:
                    raise RuntimeError("Production PostGIS connection failed") from None
                logger.warning(
                    "PostgreSQL/PostGIS unavailable. Falling back to SQLite DEMO MODE.",
                )

        # Fallback to SQLite (or explicit SQLite URL in tests)
        sqlite_url = (
            target_url
            if target_url.startswith("sqlite")
            else f"sqlite:///{settings.SQLITE_FALLBACK_PATH}"
        )
        connect_args = {"check_same_thread": False} if sqlite_url.startswith("sqlite") else {}
        sqlite_engine = create_engine(
            sqlite_url,
            connect_args=connect_args,
            pool_pre_ping=True,
        )
        self.engine = sqlite_engine
        self.SessionLocal = sessionmaker(
            bind=sqlite_engine, autoflush=False, autocommit=False, expire_on_commit=False
        )
        self.is_postgres = False
        self.is_postgis = False
        self.demo_mode = True
        self.demo_reason = "PostgreSQL/PostGIS unreachable — running local simulated DEMO MODE"

    def create_tables(self) -> None:
        assert self.engine is not None
        Base.metadata.create_all(bind=self.engine)
        if self.is_postgres:
            with self.engine.begin() as conn:
                idx_exists = conn.execute(
                    text(
                        "SELECT 1 FROM pg_indexes "
                        "WHERE tablename = 'reservations' "
                        "AND indexname = 'uq_reservations_single_confirmed_per_request'"
                    )
                ).scalar()
                if not idx_exists:
                    conn.execute(
                        text(
                            "CREATE UNIQUE INDEX IF NOT EXISTS uq_reservations_single_confirmed_per_request "
                            "ON reservations (request_id) WHERE status = 'CONFIRMED'"
                        )
                    )


db_runtime = DatabaseRuntime()


def get_db() -> Generator[Session, None, None]:
    if db_runtime.SessionLocal is None:
        db_runtime.init()
    assert db_runtime.SessionLocal is not None
    session = db_runtime.SessionLocal()
    try:
        yield session
    finally:
        session.close()


@contextmanager
def session_scope() -> Generator[Session, None, None]:
    if db_runtime.SessionLocal is None:
        db_runtime.init()
    assert db_runtime.SessionLocal is not None
    session = db_runtime.SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
