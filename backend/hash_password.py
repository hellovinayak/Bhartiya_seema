"""
Generate an ADMIN_PASSWORD_HASH value for the project .env file.

Usage:
    python backend/hash_password.py            # prompts for the password
    python backend/hash_password.py 'secret'   # non-interactive
"""
import getpass
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from auth import hash_password  # noqa: E402

if __name__ == "__main__":
    password = sys.argv[1] if len(sys.argv) > 1 else getpass.getpass("New admin password: ")
    if len(password) < 8:
        sys.exit("Password must be at least 8 characters.")
    print(f"ADMIN_PASSWORD_HASH={hash_password(password)}")
