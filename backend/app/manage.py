"""Command-line tools for whoever looks after a TRAFFIX install.

    python -m backend.app.manage users
    python -m backend.app.manage reset-code name@example.com
    python -m backend.app.manage seed-test-accounts

`seed-test-accounts` creates one dummy account per role (see TEST_ACCOUNTS.md),
or resets their details and passwords if they already exist. For local testing
only: never run it against a real deployment.

`reset-code` prints a one-time code (valid 30 minutes). The person enters it on
the sign-in screen under "Forgot password?". Use it when no administrator can
sign in to issue one from ENGINEER > Users.
"""

import sys
from uuid import uuid4

from datetime import datetime, timezone

from sqlalchemy import insert, select, update

from . import accounts, main


def _setup() -> None:
    main.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    main.metadata.create_all(main.engine)
    main._migrate_schema()
    accounts.configure(main.engine)


def list_users() -> None:
    with main.engine.connect() as connection:
        rows = connection.execute(select(accounts.users).order_by(accounts.users.c.surname)).mappings()
        for row in rows:
            state = "active" if row["active"] else "switched off"
            print(f"{accounts.display_name(row):30} {row['email']:32} {accounts.ROLE_LABELS[row['role']]:14} {state}")


def reset_code(email: str) -> None:
    with main.engine.connect() as connection:
        row = connection.execute(
            select(accounts.users.c.id).where(accounts.users.c.email == email.strip().lower())
        ).first()
    if row is None:
        sys.exit(f"No profile uses {email}.")
    issued = accounts.create_reset_code(row[0], created_by=None)
    print(f"Reset code for {email}: {issued['code']} (expires {issued['expires_at']})")


# Dummy accounts for local testing. Keep in step with TEST_ACCOUNTS.md.
TEST_ACCOUNTS = [
    ("Tendai", "Admin", "admin@traffix.test", "+263 77 100 0001", "admin", "Admin-test-2026"),
    ("Farai", "Engineer", "engineer@traffix.test", "+263 77 100 0002", "engineer", "Engineer-test-2026"),
    ("Rudo", "Reviewer", "reviewer@traffix.test", "+263 77 100 0003", "reviewer", "Reviewer-test-2026"),
    ("Tatenda", "Monitor", "monitor@traffix.test", "+263 77 100 0004", "field_monitor", "Monitor-test-2026"),
]


def seed_test_accounts() -> None:
    if main.IS_VERCEL:
        sys.exit("Refusing to create dummy accounts on a Vercel deployment.")
    now = datetime.now(timezone.utc).isoformat()
    with main.engine.begin() as connection:
        for first, surname, email, phone, role, password in TEST_ACCOUNTS:
            values = dict(first_names=first, surname=surname, phone=phone, role=role,
                          password_hash=accounts.hash_password(password), active=True, updated_at=now)
            existing = connection.execute(select(accounts.users.c.id).where(accounts.users.c.email == email)).first()
            if existing:
                connection.execute(update(accounts.users).where(accounts.users.c.id == existing[0]).values(**values))
                print(f"reset    {email:26} {accounts.ROLE_LABELS[role]}")
            else:
                connection.execute(insert(accounts.users).values(id=str(uuid4()), email=email, created_at=now, **values))
                print(f"created  {email:26} {accounts.ROLE_LABELS[role]}")


if __name__ == "__main__":
    _setup()
    if sys.argv[1:2] == ["users"]:
        list_users()
    elif sys.argv[1:2] == ["seed-test-accounts"]:
        seed_test_accounts()
    elif sys.argv[1:2] == ["reset-code"] and len(sys.argv) == 3:
        reset_code(sys.argv[2])
    else:
        sys.exit(__doc__)
