from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.auth_dependency import get_current_user
from app.schemas.context import BrowserContextRequest, TerminalContextRequest
from app.models.context import BrowserContext

router = APIRouter(prefix="/context", tags=["Context"])


@router.post("/browser")
async def save_context(
    context: BrowserContextRequest,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        new_context = BrowserContext(
            url=context.url,
            title=context.title,
            headings=context.headings,
            code=context.code,
            text=context.text,
            user_id=user.id,
        )

        db.add(new_context)
        await db.commit()

        return {"success": True, "message": "Context saved successfully"}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/terminal")
async def save_terminal_context(
    context: TerminalContextRequest,
    user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        time = int(context.timestamp)

        new_context = TerminalContext(
            command=context.command,
            exit_code=context.exit_code,
            cwd=context.cwd,
            timestamp=time,
            user_id=user.id,
        )

        db.add(new_context)
        await db.commit()

        return {"success": True, "message": "Context saved successfully"}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
