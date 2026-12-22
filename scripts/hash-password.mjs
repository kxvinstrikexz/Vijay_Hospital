import crypto from 'node:crypto';
import readline from 'node:readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

const argPassword = process.argv[2];
if (argPassword) {
  if (argPassword.length < 6) {
    console.error('Error: Password should be at least 6 characters long.');
    process.exit(1);
  }
  console.log(hashPassword(argPassword));
  process.exit(0);
}

rl.question('Enter password to hash for DOCTOR_PASSWORD_HASH: ', (answer) => {
  rl.close();
  const trimmed = answer.trim();
  if (trimmed.length < 6) {
    console.error('Error: Password should be at least 6 characters long.');
    process.exit(1);
  }
  console.log('\nAdd this line to your server environment (.env):\n');
  console.log(`DOCTOR_PASSWORD_HASH=${hashPassword(trimmed)}\n`);
});
