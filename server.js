require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const SALT_ROUNDS = parseInt(process.env.SALT_ROUNDS) || 12;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: '请求过于频繁，请稍后再试' }
});
app.use('/api/auth', limiter);

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'electroplating',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000
});

pool.on('error', (err) => {
  console.error('PostgreSQL连接池错误:', err);
});

async function initDatabase() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        email VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        last_login TIMESTAMP WITH TIME ZONE
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS simulations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        current_density REAL NOT NULL,
        additive_concentration REAL NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS snapshots (
        id BIGSERIAL PRIMARY KEY,
        simulation_id INTEGER NOT NULL REFERENCES simulations(id) ON DELETE CASCADE,
        time_step INTEGER NOT NULL,
        fill_percentage REAL,
        has_void BOOLEAN,
        void_volume REAL,
        void_count INTEGER,
        max_void_volume REAL,
        max_void_depth REAL,
        void_percentage REAL,
        avg_additive_concentration REAL,
        avg_copper_ion_concentration REAL,
        min_copper_ion_concentration REAL,
        uniformity_index REAL,
        bottom_fill_percentage REAL,
        middle_fill_percentage REAL,
        top_fill_percentage REAL,
        interface_point_count INTEGER,
        copper_data JSONB,
        additive_data JSONB,
        copper_ion_data JSONB,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_snapshots_time_brin 
      ON snapshots USING BRIN (created_at, time_step)
      WITH (pages_per_range = 32)
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_snapshots_simulation_time 
      ON snapshots (simulation_id, time_step DESC)
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_snapshots_void 
      ON snapshots (simulation_id, has_void)
      WHERE has_void = true
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_simulations_user 
      ON simulations (user_id, created_at DESC)
    `);

    console.log('✅ PostgreSQL数据库初始化完成');
    console.log('✅ BRIN索引已创建用于加速时间序列查询');
  } catch (err) {
    console.error('数据库初始化失败:', err);
    throw err;
  }
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

  if (!token) {
    return res.status(401).json({ error: '未提供认证令牌' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({ error: '令牌已过期，请重新登录' });
      }
      return res.status(403).json({ error: '无效的认证令牌' });
    }
    
    req.user = user;
    next();
  });
}

async function checkSimulationOwnership(req, res, next) {
  const simulationId = req.params.id || req.body.simulation_id;
  
  if (!simulationId) {
    return res.status(400).json({ error: '缺少模拟ID' });
  }

  try {
    const result = await pool.query(
      'SELECT user_id FROM simulations WHERE id = $1',
      [simulationId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: '模拟不存在' });
    }

    if (result.rows[0].user_id !== req.user.id) {
      return res.status(403).json({ error: '无权限访问此模拟' });
    }

    next();
  } catch (err) {
    console.error('权限检查错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
}

app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: '请填写所有必填字段' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: '密码长度至少6位' });
    }

    const existingUser = await pool.query(
      'SELECT id FROM users WHERE username = $1 OR email = $2',
      [username, email]
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: '用户名或邮箱已被使用' });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const result = await pool.query(
      'INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id, username, email',
      [username, email.toLowerCase(), passwordHash]
    );

    res.json({ 
      message: '注册成功', 
      user: result.rows[0] 
    });
  } catch (err) {
    console.error('注册错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '请输入用户名和密码' });
    }

    const result = await pool.query(
      'SELECT * FROM users WHERE username = $1',
      [username]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    const user = result.rows[0];
    const isValid = await bcrypt.compare(password, user.password_hash);

    if (!isValid) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    await pool.query(
      'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    const token = jwt.sign(
      { id: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email
      },
      expiresIn: JWT_EXPIRES_IN
    });
  } catch (err) {
    console.error('登录错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, username, email, created_at, last_login FROM users WHERE id = $1',
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: '用户不存在' });
    }

    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('获取用户信息错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.post('/api/simulations', authenticateToken, async (req, res) => {
  try {
    const { name, current_density, additive_concentration } = req.body;
    
    const result = await pool.query(
      `INSERT INTO simulations (user_id, name, current_density, additive_concentration) 
       VALUES ($1, $2, $3, $4) 
       RETURNING id, name, current_density, additive_concentration, created_at`,
      [req.user.id, name || '未命名模拟', current_density, additive_concentration]
    );
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error('创建模拟错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/simulations', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT s.*, 
        (SELECT COUNT(*) FROM snapshots sn WHERE sn.simulation_id = s.id) as snapshot_count
       FROM simulations s 
       WHERE s.user_id = $1 
       ORDER BY s.created_at DESC`,
      [req.user.id]
    );
    
    res.json(result.rows);
  } catch (err) {
    console.error('查询模拟列表错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/simulations/:id', authenticateToken, checkSimulationOwnership, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT s.*, 
        (SELECT COUNT(*) FROM snapshots sn WHERE sn.simulation_id = s.id) as snapshot_count
       FROM simulations s WHERE s.id = $1`,
      [req.params.id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: '模拟不存在' });
    }
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error('查询模拟错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.delete('/api/simulations/:id', authenticateToken, checkSimulationOwnership, async (req, res) => {
  try {
    await pool.query('DELETE FROM simulations WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('删除模拟错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.post('/api/snapshots', authenticateToken, checkSimulationOwnership, async (req, res) => {
  try {
    const { 
      simulation_id, time_step, fill_percentage, has_void,
      void_volume, void_count, max_void_volume, max_void_depth,
      void_percentage, avg_additive_concentration,
      avg_copper_ion_concentration, min_copper_ion_concentration,
      uniformity_index, bottom_fill_percentage, middle_fill_percentage,
      top_fill_percentage, interface_point_count,
      copper_data, additive_data, copper_ion_data
    } = req.body;
    
    const result = await pool.query(
      `INSERT INTO snapshots (
        simulation_id, time_step, fill_percentage, has_void,
        void_volume, void_count, max_void_volume, max_void_depth,
        void_percentage, avg_additive_concentration,
        avg_copper_ion_concentration, min_copper_ion_concentration,
        uniformity_index, bottom_fill_percentage, middle_fill_percentage,
        top_fill_percentage, interface_point_count,
        copper_data, additive_data, copper_ion_data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
      RETURNING id`,
      [
        simulation_id, time_step, fill_percentage, has_void,
        void_volume || 0, void_count || 0, max_void_volume || 0, max_void_depth || 0,
        void_percentage || 0,
        avg_additive_concentration || 0, avg_copper_ion_concentration || 0,
        min_copper_ion_concentration || 0, uniformity_index || 0,
        bottom_fill_percentage || 0, middle_fill_percentage || 0,
        top_fill_percentage || 0, interface_point_count || 0,
        JSON.stringify(copper_data), JSON.stringify(additive_data),
        JSON.stringify(copper_ion_data || [])
      ]
    );
    
    res.json({ id: result.rows[0].id });
  } catch (err) {
    console.error('保存快照错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/simulations/:id/snapshots', authenticateToken, checkSimulationOwnership, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const result = await pool.query(
      `SELECT * FROM snapshots 
       WHERE simulation_id = $1 
       ORDER BY time_step DESC 
       LIMIT $2`,
      [req.params.id, limit]
    );
    
    res.json(result.rows.map(s => ({
      ...s,
      has_void: !!s.has_void,
      copper_data: s.copper_data,
      additive_data: s.additive_data,
      copper_ion_data: s.copper_ion_data || null
    })));
  } catch (err) {
    console.error('查询快照错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/snapshots/:id/metrics', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT s.id, s.simulation_id, s.time_step, s.fill_percentage,
              s.has_void, s.void_volume, s.void_count, s.max_void_volume,
              s.max_void_depth, s.void_percentage, s.avg_additive_concentration,
              s.avg_copper_ion_concentration, s.min_copper_ion_concentration,
              s.uniformity_index, s.bottom_fill_percentage, s.middle_fill_percentage,
              s.top_fill_percentage, s.interface_point_count, s.created_at,
              sim.user_id
       FROM snapshots s
       JOIN simulations sim ON s.simulation_id = sim.id
       WHERE s.id = $1`,
      [req.params.id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: '快照不存在' });
    }

    const snapshot = result.rows[0];
    if (snapshot.user_id !== req.user.id) {
      return res.status(403).json({ error: '无权限访问此快照' });
    }

    delete snapshot.user_id;
    res.json({
      ...snapshot,
      has_void: !!snapshot.has_void
    });
  } catch (err) {
    console.error('查询快照指标错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/simulations/:id/timeseries', authenticateToken, checkSimulationOwnership, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT time_step, fill_percentage, has_void, void_volume,
              avg_copper_ion_concentration, uniformity_index,
              bottom_fill_percentage, top_fill_percentage,
              created_at
       FROM snapshots 
       WHERE simulation_id = $1 
       ORDER BY time_step ASC`,
      [req.params.id]
    );
    
    res.json(result.rows.map(r => ({
      ...r,
      has_void: !!r.has_void,
      timestamp: r.created_at
    })));
  } catch (err) {
    console.error('查询时间序列错误:', err);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    const dbResult = await pool.query('SELECT 1 as alive');
    res.json({
      status: 'healthy',
      database: dbResult.rows[0].alive === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({
      status: 'unhealthy',
      error: err.message
    });
  }
});

app.get('*', (req, res) => {
  if (!req.path.startsWith('/api/')) {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
});

async function startServer() {
  try {
    await initDatabase();
    
    app.listen(PORT, () => {
      console.log(`\n🚀 服务器运行在 http://localhost:${PORT}`);
      console.log(`📊 健康检查: http://localhost:${PORT}/api/health`);
      console.log(`🔐 JWT认证已启用`);
      console.log(`🗄️  PostgreSQL + BRIN索引已配置\n`);
    });
  } catch (err) {
    console.error('服务器启动失败:', err);
    process.exit(1);
  }
}

process.on('SIGINT', async () => {
  console.log('\n正在关闭服务器...');
  await pool.end();
  process.exit(0);
});

process.on('unhandledRejection', (err) => {
  console.error('未处理的Promise拒绝:', err);
});

startServer();
