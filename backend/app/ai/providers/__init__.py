from app.ai.providers.base import Provider, ProviderError
from app.ai.providers.gemini import GeminiProvider
from app.ai.providers.groq import GroqProvider
from app.ai.providers.inferway import InferwayProvider
from app.ai.providers.nvidia import NvidiaProvider
from app.ai.providers.offline import OfflineProvider

PROVIDERS: dict[str, type[Provider]] = {
    "gemini": GeminiProvider,
    "nvidia": NvidiaProvider,
    "inferway": InferwayProvider,
    "groq": GroqProvider,
    "offline": OfflineProvider,
}


def build_provider(name: str) -> Provider:
    cls = PROVIDERS.get(name, OfflineProvider)
    return cls()


__all__ = [
    "PROVIDERS",
    "Provider",
    "ProviderError",
    "build_provider",
    "GeminiProvider",
    "GroqProvider",
    "InferwayProvider",
    "NvidiaProvider",
    "OfflineProvider",
]
