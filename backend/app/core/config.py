from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://opspilot:opspilot@localhost:5432/opspilot"
    redis_url: str = "redis://localhost:6379/0"

    jwt_secret_key: str = "dev-change-me-in-production-min-32-chars"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    cors_origins: str = "http://localhost:3000"
    environment: str = "development"
    log_level: str = "INFO"

    ai_provider: str = "mock"
    gemini_api_key: str = ""

    cookie_secure: bool | None = None

    @property
    def cors_origin_list(self) -> list[str]:
        raw = self.cors_origins.strip().strip("[]")
        return [o.strip().strip('"').strip("'") for o in raw.split(",") if o.strip()]

    @property
    def effective_cookie_secure(self) -> bool:
        if self.cookie_secure is not None:
            return self.cookie_secure
        return self.environment.lower() == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
