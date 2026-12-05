"""Vercel entry point for the TRIARCH FastAPI gateway."""

from backend.merge_engine.service import app

__all__ = ["app"]
