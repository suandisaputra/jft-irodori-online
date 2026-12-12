-- Memisahkan akun Admin dari akun guru dan siswa.
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_unique
ON admin_users(user_id);

CREATE INDEX IF NOT EXISTS idx_users_status
ON users(role, status);
