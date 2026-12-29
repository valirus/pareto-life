from pydantic import BaseModel


class ErrorOut(BaseModel):
    detail: str | list


class PageOut(BaseModel):
    items: list
    total: int
