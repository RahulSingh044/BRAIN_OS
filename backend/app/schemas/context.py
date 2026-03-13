from pydantic import BaseModel


class BrowserContextRequest(BaseModel):
    url: str
    title: str
    headings: list[str]
    code: list[str]
    text: str
    user_id: str


class TerminalContextRequest(BaseModel):
    command: str
    exit_code: str
    cwd: str
    timestamp: int
    user_id: str
