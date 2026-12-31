from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, EmailStr

from app.schemas.auth import NonEmptyName, RoleType


class CreateOrgRequest(BaseModel):
    name: NonEmptyName


class MemberResponse(BaseModel):
    id: UUID
    user_id: UUID
    email: str
    full_name: str
    role: RoleType
    created_at: datetime


class AddMemberRequest(BaseModel):
    email: EmailStr
    role: RoleType = "member"


class UpdateMemberRoleRequest(BaseModel):
    role: RoleType
