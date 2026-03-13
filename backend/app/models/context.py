from sqlalchemy import Column, String, DateTime, ForeignKey, text
from sqlalchemy.dialects.postgresql import UUID, ARRAY
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.core.database import Base


class BrowserContext(Base):
    __tablename__ = "browser_context"

    id = Column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )

    url = Column(String)
    title = Column(String)
    text = Column(String)

    headings = Column(ARRAY(String), default=list)
    code = Column(ARRAY(String), default=list)

    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"))

    created_at = Column(DateTime(timezone=True), server_default=func.now())

    user = relationship("User", back_populates="browser_contexts")


class TerminalContext(Base):
    __tablename__ = "terminal_context"

    id = Column(
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    )

    command = Column(String)
    exit_code = Column(String)
    cwd = Column(String)

    timestamp = Column(DateTime(timezone=True), server_default=func.now())

    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"))

    user = relationship("User", back_populates="terminal_contexts")
