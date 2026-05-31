require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'postgres',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
});

async function createDatabase() {
  const dbName = process.env.DB_NAME || 'electroplating';
  
  try {
    console.log(`检查数据库 "${dbName}" 是否存在...`);
    
    const checkResult = await pool.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName]
    );
    
    if (checkResult.rows.length === 0) {
      console.log(`创建数据库 "${dbName}"...`);
      await pool.query(`CREATE DATABASE ${dbName}`);
      console.log(`✅ 数据库 "${dbName}" 创建成功`);
    } else {
      console.log(`✅ 数据库 "${dbName}" 已存在`);
    }
    
    await pool.end();
    console.log('\n🎉 数据库初始化完成！\n');
    console.log('请运行 `npm install` 安装依赖，然后运行 `npm start` 启动服务器。');
    
  } catch (err) {
    console.error('数据库创建失败:', err.message);
    console.log('\n请确保PostgreSQL服务已启动，并且连接配置正确。');
    console.log('检查 .env 文件中的 DB_HOST, DB_PORT, DB_USER, DB_PASSWORD 配置。\n');
    process.exit(1);
  }
}

createDatabase();
