module.exports = {
  apps: [
    {
      name: 'exitguards-backend',
      cwd: '/opt/exitguards/backend',
      script: 'dist/index.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      env: {
        NODE_ENV: 'production',
        PORT: 3101,
      },
    },
  ],
};
