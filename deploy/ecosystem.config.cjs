module.exports = {
  apps: [
    {
      name: 'exitguards-backend',
      cwd: '/var/www/exitguards/backend',
      script: 'dist/index.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 3101,
      },
      out_file: '/var/log/pm2/exitguards-out.log',
      error_file: '/var/log/pm2/exitguards-err.log',
      merge_logs: true,
    },
  ],
};
