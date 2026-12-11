-- Status pendaftaran guru: pending, active, rejected.
-- Admin utama dibuat terpisah melalui ADMIN_SETUP_KEY; jangan otomatis
-- mengangkat pendaftar guru pertama menjadi admin.
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
CREATE TABLE IF NOT EXISTS admin_users (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role,status);
