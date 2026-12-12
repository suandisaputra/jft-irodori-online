import BANK from './questions.json';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });

const clean = (s, n = 80) => String(s ?? '').trim().slice(0, n);

const enc = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

const dec = (s) =>
  Uint8Array.from(
    atob(s.replace(/-/g, '+').replace(/_/g, '/')),
    c => c.charCodeAt(0)
  );

async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: 100000,
      hash: 'SHA-256'
    },
    key,
    256
  );

  return `${enc(salt)}.${enc(bits)}`;
}

async function verifyPassword(password, stored) {
  try {
    const [salt] = stored.split('.');
    if (!salt) return false;
    return (await hashPassword(password, dec(salt))) === stored;
  } catch {
    return false;
  }
}

async function tokenHash(token) {
  return enc(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(token)
    )
  );
}

function makeClassCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

async function currentUser(req, env) {
  const token = req.headers
    .get('authorization')
    ?.replace(/^Bearer\s+/i, '');

  if (!token) return null;

  const user = await env.DB.prepare(`
    SELECT
      users.id,
      users.name,
      users.username,
      users.role,
      users.status,
      CASE
        WHEN admin_users.user_id IS NOT NULL THEN 'admin'
        ELSE users.role
      END AS access_role
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    LEFT JOIN admin_users ON admin_users.user_id = users.id
    WHERE sessions.token_hash = ?
      AND sessions.expires_at > ?
  `).bind(
    await tokenHash(token),
    Math.floor(Date.now() / 1000)
  ).first();

  if (!user) return null;

  if (user.role === 'teacher' && user.status !== 'active') {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.access_role
  };
}

async function createSession(user, env) {
  const token = enc(crypto.getRandomValues(new Uint8Array(32)));

  await env.DB.prepare(
    'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)'
  ).bind(
    await tokenHash(token),
    user.id,
    Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30
  ).run();

  const admin = await env.DB.prepare(
    'SELECT user_id FROM admin_users WHERE user_id = ?'
  ).bind(user.id).first();

  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      role: admin ? 'admin' : user.role
    }
  };
}

function publicQuestion(q, i) {
  return {
    id: i,
    section: q[0],
    prompt: q[1],
    text: q[2],
    choices: q.slice(3, 7)
  };
}

async function handle(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'access-control-allow-origin': url.origin,
        'access-control-allow-headers': 'content-type,authorization',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS'
      }
    });
  }

  if (!path.startsWith('/api/')) {
    return env.ASSETS.fetch(req);
  }

  if (path === '/api/health' && req.method === 'GET') {
    return json({ ok: true, service: 'JFT-Basic A2' });
  }

  // PEMBUATAN ADMIN UTAMA
  if (path === '/api/setup-admin' && req.method === 'POST') {
    const b = await req.json();

    if (!env.ADMIN_SETUP_KEY || b.setupKey !== env.ADMIN_SETUP_KEY) {
      return json({ error: 'Kunci Admin tidak cocok.' }, 403);
    }

    const name = clean(b.name);
    const username = clean(b.username, 40).toLowerCase();
    const password = String(b.password || '');

    if (
      !name ||
      !/^[a-z0-9._-]{3,40}$/.test(username) ||
      password.length < 10
    ) {
      return json({
        error: 'Nama, username, atau kata sandi Admin tidak valid.'
      }, 400);
    }

    const existsAdmin = await env.DB.prepare(
      'SELECT user_id FROM admin_users LIMIT 1'
    ).first();

    if (existsAdmin) {
      return json({
        error: 'Admin utama sudah dibuat. Silakan login.'
      }, 409);
    }

    try {
      const existingUser = await env.DB.prepare(
        'SELECT id, role, status FROM users WHERE username = ?'
      ).bind(username).first();

      if (existingUser) {
        if (
          existingUser.role === 'teacher' &&
          existingUser.status === 'active'
        ) {
          await env.DB.prepare(
            'INSERT INTO admin_users(user_id) VALUES(?)'
          ).bind(existingUser.id).run();

          return json({
            ok: true,
            message: 'Akun Admin berhasil dipulihkan. Silakan login.'
          });
        }

        return json({
          error: 'Username sudah dipakai akun lain. Gunakan username berbeda.'
        }, 409);
      }

      const passwordHash = await hashPassword(password);

      const results = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO users(name,username,password_hash,role,status)
          VALUES(?,?,?,'teacher','active')
        `).bind(name, username, passwordHash),

        env.DB.prepare(`
          INSERT INTO admin_users(user_id)
          SELECT id FROM users
          WHERE username = ?
            AND role = 'teacher'
            AND status = 'active'
        `).bind(username)
      ]);

      if (
        !results[0]?.meta?.changes ||
        !results[1]?.meta?.changes
      ) {
        return json({
          error: 'Pembuatan Admin belum berhasil.'
        }, 500);
      }

      return json({
        ok: true,
        message: 'Admin utama berhasil dibuat. Silakan login.'
      });

    } catch (error) {
      console.error('Gagal membuat Admin:', error);
      return json({
        error: 'DETAIL: ' + String(error?.message || error)
      }, 500);
    }
  }

  // PENDAFTARAN GURU
  if (path === '/api/register-teacher' && req.method === 'POST') {
    const b = await req.json();

    const name = clean(b.name);
    const username = clean(b.username, 40).toLowerCase();
    const password = String(b.password || '');

    if (
      !name ||
      !/^[a-z0-9._-]{3,40}$/.test(username) ||
      password.length < 8
    ) {
      return json({
        error: 'Nama wajib diisi, username 3-40 karakter, dan kata sandi minimal 8 karakter.'
      }, 400);
    }

    try {
      await env.DB.prepare(`
        INSERT INTO users(name,username,password_hash,role,status)
        VALUES(?,?,?,'teacher','pending')
      `).bind(
        name,
        username,
        await hashPassword(password)
      ).run();
    } catch {
      return json({
        error: 'Username sudah digunakan. Silakan pilih username lain.'
      }, 409);
    }

    return json({
      ok: true,
      message: 'Pendaftaran guru berhasil. Tunggu persetujuan Admin.'
    });
  }

  // PENDAFTARAN SISWA DENGAN KODE KELAS
  if (path === '/api/register' && req.method === 'POST') {
    const b = await req.json();

    const name = clean(b.name);
    const username = clean(b.username, 40).toLowerCase();
    const password = String(b.password || '');
    const joinCode = clean(b.joinCode, 20).toUpperCase();

    if (
      !name ||
      !/^[a-z0-9._-]{3,40}$/.test(username) ||
      password.length < 8 ||
      !joinCode
    ) {
      return json({
        error: 'Lengkapi nama, username, kata sandi minimal 8 karakter, dan kode kelas.'
      }, 400);
    }

    const classInfo = await env.DB.prepare(`
      SELECT id, name
      FROM classes
      WHERE code = ?
        AND status = 'active'
    `).bind(joinCode).first();

    if (!classInfo) {
      return json({
        error: 'Kode kelas tidak ditemukan atau kelas sudah tidak aktif.'
      }, 403);
    }

    try {
      const passwordHash = await hashPassword(password);

      // Kedua proses dijalankan dalam satu batch database.
      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO users(name,username,password_hash,role,status)
          VALUES(?,?,?,'student','active')
        `).bind(name, username, passwordHash),

        env.DB.prepare(`
          INSERT INTO class_members(class_id,user_id)
          SELECT ?, id
          FROM users
          WHERE username = ?
            AND role = 'student'
        `).bind(classInfo.id, username)
      ]);

    } catch (error) {
      console.error('Pendaftaran siswa gagal:', error);
      return json({
        error: 'Pendaftaran gagal. Username mungkin sudah digunakan.'
      }, 409);
    }

    return json({
      ok: true,
      message: `Pendaftaran berhasil. Anda terdaftar di kelas ${classInfo.name}. Silakan login.`
    });
  }

  // LOGIN
  if (path === '/api/login' && req.method === 'POST') {
    const b = await req.json();

    const username = clean(b.username, 40).toLowerCase();
    const password = String(b.password || '');

    const user = await env.DB.prepare(
      'SELECT * FROM users WHERE username = ?'
    ).bind(username).first();

    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return json({
        error: 'Username atau kata sandi salah.'
      }, 401);
    }

    const admin = await env.DB.prepare(
      'SELECT user_id FROM admin_users WHERE user_id = ?'
    ).bind(user.id).first();

    if (user.role === 'teacher' && !admin && user.status !== 'active') {
      return json({
        error: user.status === 'rejected'
          ? 'Pendaftaran guru ditolak Admin.'
          : 'Akun guru belum disetujui Admin.'
      }, 403);
    }

    return json(await createSession(user, env));
  }

  // LOGOUT
  if (path === '/api/logout' && req.method === 'POST') {
    const token = req.headers
      .get('authorization')
      ?.replace(/^Bearer\s+/i, '');

    if (token) {
      await env.DB.prepare(
        'DELETE FROM sessions WHERE token_hash = ?'
      ).bind(await tokenHash(token)).run();
    }

    return json({ ok: true });
  }

  const user = await currentUser(req, env);

  if (path === '/api/me' && req.method === 'GET') {
    return user
      ? json({ user })
      : json({ error: 'Silakan login.' }, 401);
  }

  if (!user) {
    return json({
      error: 'Silakan login terlebih dahulu.'
    }, 401);
  }

  // DAFTAR SOAL
  if (path === '/api/questions' && req.method === 'GET') {
    return json({
      questions: BANK.map(publicQuestion)
    });
  }

  // KIRIM HASIL UJIAN SISWA
  if (path === '/api/results' && req.method === 'POST') {
    if (user.role !== 'student') {
      return json({
        error: 'Hanya akun siswa yang dapat mengirim ujian.'
      }, 403);
    }

    const b = await req.json();
    const answers = b.answers || {};

    let score = 0;

    BANK.forEach((q, i) => {
      if (Number(answers[i]) === q[7]) {
        score++;
      }
    });

    const total = BANK.length;
    const percent = total
      ? Math.round(score / total * 100)
      : 0;

    const result = await env.DB.prepare(`
      INSERT INTO results(user_id,score,total,percent,answers_json)
      VALUES(?,?,?,?,?)
    `).bind(
      user.id,
      score,
      total,
      percent,
      JSON.stringify(answers)
    ).run();

    return json({
      id: result.meta.last_row_id,
      score,
      total,
      percent,
      submittedAt: new Date().toISOString()
    });
  }

  // RIWAYAT NILAI SISWA
  if (path === '/api/my-results' && req.method === 'GET') {
    if (user.role !== 'student') {
      return json({
        error: 'Khusus akun siswa.'
      }, 403);
    }

    const rows = await env.DB.prepare(`
      SELECT id,score,total,percent,submitted_at
      FROM results
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT 50
    `).bind(user.id).all();

    return json({
      results: rows.results
    });
  }

  // DAFTAR PENDAFTARAN GURU UNTUK ADMIN
  if (path === '/api/admin/teachers' && req.method === 'GET') {
    if (user.role !== 'admin') {
      return json({ error: 'Khusus Admin.' }, 403);
    }

    const rows = await env.DB.prepare(`
      SELECT id,name,username,status,created_at
      FROM users
      WHERE role = 'teacher'
        AND id NOT IN (
          SELECT user_id FROM admin_users
        )
      ORDER BY id DESC
    `).all();

    return json({
      teachers: rows.results
    });
  }

  // SETUJUI ATAU TOLAK PENDAFTARAN GURU
  if (path === '/api/admin/teacher-status' && req.method === 'POST') {
    if (user.role !== 'admin') {
      return json({ error: 'Khusus Admin.' }, 403);
    }

    const b = await req.json();
    const status = ['active', 'rejected'].includes(b.status)
      ? b.status
      : null;

    const id = Number(b.id);

    if (!status || !Number.isInteger(id) || id <= 0) {
      return json({
        error: 'Data status guru tidak valid.'
      }, 400);
    }

    const result = await env.DB.prepare(`
      UPDATE users
      SET status = ?
      WHERE id = ?
        AND role = 'teacher'
        AND id NOT IN (
          SELECT user_id FROM admin_users
        )
    `).bind(status, id).run();

    if (!result.meta.changes) {
      return json({
        error: 'Data guru tidak ditemukan.'
      }, 404);
    }

    if (status === 'rejected') {
      await env.DB.prepare(`
        DELETE FROM sessions
        WHERE user_id = ?
      `).bind(id).run();
    }

    return json({
      ok: true,
      message: status === 'active'
        ? 'Guru berhasil disetujui.'
        : 'Pendaftaran guru ditolak.'
    });
  }

  // DAFTAR KELAS - ADMIN SAJA
  if (path === '/api/admin/classes' && req.method === 'GET') {
    if (user.role !== 'admin') {
      return json({ error: 'Khusus Admin.' }, 403);
    }

    const rows = await env.DB.prepare(`
      SELECT
        classes.id,
        classes.name,
        classes.code,
        classes.status,
        classes.created_at,
        COUNT(class_members.id) AS student_count
      FROM classes
      LEFT JOIN class_members
        ON class_members.class_id = classes.id
      GROUP BY classes.id
      ORDER BY classes.id DESC
    `).all();

    return json({
      classes: rows.results
    });
  }

  // BUAT KELAS BARU - ADMIN SAJA
  if (path === '/api/admin/classes' && req.method === 'POST') {
    if (user.role !== 'admin') {
      return json({ error: 'Khusus Admin.' }, 403);
    }

    const b = await req.json();
    const name = clean(b.name, 80);

    if (!name) {
      return json({
        error: 'Nama kelas wajib diisi.'
      }, 400);
    }

    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = makeClassCode();

        try {
          const result = await env.DB.prepare(`
            INSERT INTO classes(name,code,created_by,status)
            VALUES(?,?,?,'active')
          `).bind(name, code, user.id).run();

          return json({
            ok: true,
            message: 'Kelas berhasil dibuat.',
            class: {
              id: result.meta.last_row_id,
              name,
              code,
              status: 'active'
            }
          });
        } catch (error) {
          const existing = await env.DB.prepare(
            'SELECT id FROM classes WHERE code = ?'
          ).bind(code).first();

          if (!existing) throw error;
        }
      }

      return json({
        error: 'Kode kelas gagal dibuat. Silakan coba lagi.'
      }, 500);

    } catch (error) {
      console.error('Gagal membuat kelas:', error);
      return json({
        error: 'Gagal membuat kelas: ' + String(error?.message || error)
      }, 500);
    }
  }

  // DAFTAR SISWA DALAM KELAS - ADMIN SAJA
  if (path === '/api/admin/class-students' && req.method === 'GET') {
    if (user.role !== 'admin') {
      return json({ error: 'Khusus Admin.' }, 403);
    }

    const classId = Number(url.searchParams.get('classId'));

    if (!Number.isInteger(classId) || classId <= 0) {
      return json({
        error: 'ID kelas tidak valid.'
      }, 400);
    }

    const classInfo = await env.DB.prepare(`
      SELECT id,name,code,status
      FROM classes
      WHERE id = ?
    `).bind(classId).first();

    if (!classInfo) {
      return json({
        error: 'Kelas tidak ditemukan.'
      }, 404);
    }

    const rows = await env.DB.prepare(`
      SELECT
        users.id,
        users.name,
        users.username,
        class_members.joined_at
      FROM class_members
      JOIN users ON users.id = class_members.user_id
      WHERE class_members.class_id = ?
      ORDER BY users.name ASC
    `).bind(classId).all();

    return json({
      class: classInfo,
      students: rows.results
    });
  }

  // RINGKASAN ADMIN DAN GURU
  if (path === '/api/admin/summary' && req.method === 'GET') {
    if (!['admin', 'teacher'].includes(user.role)) {
      return json({
        error: 'Akses ditolak.'
      }, 403);
    }

    const students = await env.DB.prepare(`
      SELECT COUNT(*) AS count
      FROM users
      WHERE role = 'student'
    `).first();

    const exams = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM results'
    ).first();

    const rows = await env.DB.prepare(`
      SELECT
        results.id,
        users.name,
        users.username,
        results.score,
        results.total,
        results.percent,
        results.submitted_at
      FROM results
      JOIN users ON users.id = results.user_id
      ORDER BY results.id DESC
      LIMIT 200
    `).all();

    return json({
      students: students.count,
      exams: exams.count,
      results: rows.results
    });
  }

  return json({
    error: 'Endpoint tidak ditemukan.'
  }, 404);
}

export default {
  fetch: handle
};
