"""Centralized logging configuration without in-place LogRecord mutation."""

import copy
import logging
import sys
from typing import Optional


class LogFormatter(logging.Formatter):
    """Colored console log formatter safe for multi-handler pipelines."""

    COLORS = {
        "DEBUG": "\033[36m",
        "INFO": "\033[32m",
        "WARNING": "\033[33m",
        "ERROR": "\033[31m",
        "CRITICAL": "\033[35m",
    }
    RESET = "\033[0m"

    def __init__(self, use_color: bool = True, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.use_color = use_color

    def format(self, record: logging.LogRecord) -> str:
        if self.use_color and record.levelname in self.COLORS:
            cloned = copy.copy(record)
            cloned.levelname = f"{self.COLORS[record.levelname]}{record.levelname}{self.RESET}"
            return super().format(cloned)
        return super().format(record)


class LoggingConfig:
    _initialized: bool = False

    @classmethod
    def setup(
        cls,
        level: str = "INFO",
        log_format: Optional[str] = None,
        date_format: Optional[str] = None,
        use_color: bool = True,
        log_file: Optional[str] = None,
    ) -> None:
        if cls._initialized:
            return

        if log_format is None:
            log_format = "%(asctime)s | %(levelname)-8s | %(name)s:%(lineno)d | %(message)s"
        if date_format is None:
            date_format = "%Y-%m-%d %H:%M:%S"

        root_logger = logging.getLogger()
        log_level = getattr(logging, level.upper(), logging.INFO)
        root_logger.setLevel(log_level)
        root_logger.handlers.clear()

        console_handler = logging.StreamHandler(sys.stdout)
        console_handler.setLevel(log_level)
        console_handler.setFormatter(
            LogFormatter(use_color=use_color, fmt=log_format, datefmt=date_format)
        )
        root_logger.addHandler(console_handler)

        if log_file:
            file_handler = logging.FileHandler(log_file, encoding="utf-8")
            file_handler.setLevel(log_level)
            file_handler.setFormatter(logging.Formatter(fmt=log_format, datefmt=date_format))
            root_logger.addHandler(file_handler)

        logging.getLogger("httpx").setLevel(logging.WARNING)
        logging.getLogger("httpcore").setLevel(logging.WARNING)
        logging.getLogger("uvicorn").setLevel(logging.INFO)
        logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
        logging.getLogger("trafilatura").setLevel(logging.WARNING)

        cls._initialized = True

    @classmethod
    def reset(cls) -> None:
        cls._initialized = False
        root_logger = logging.getLogger()
        root_logger.handlers.clear()


def setup_logging(debug: bool = False, log_file: Optional[str] = None) -> None:
    level = "DEBUG" if debug else "INFO"
    LoggingConfig.setup(level=level, log_file=log_file)


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
