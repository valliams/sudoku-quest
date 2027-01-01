import fs from 'node:fs';
import pg from 'pg';
import { loadConfig } from '../config/env.js';
import { VoucherAdmin, VoucherCipher, parseVoucherCsv } from '../modules/leaderboard/vouchers.js';

const USAGE = `Usage: npm run vouchers -- <command>
  stock              Vouchers available per kind
  import <file.csv>  Add codes ("-" reads standard input). First line: kind,brand,value,code,pin,expires_on
  pending            Winners waiting for approval
  approve <id>       Let the winner see the code
  reject <id>        Withdraw the coupon and return the voucher to the stock`;

async function main() {
  const [command, argument] = process.argv.slice(2);
  const config = loadConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  const admin = new VoucherAdmin(pool);
  try {
    if (command === 'stock') console.table(await admin.stock(new Date()));
    else if (command === 'pending') console.table(await admin.pending());
    else if (command === 'import' && argument) {
      if (!config.voucherKey) throw new Error('Set VOUCHER_ENCRYPTION_KEY first (openssl rand -hex 32).');
      const vouchers = parseVoucherCsv(fs.readFileSync(argument === '-' ? 0 : argument, 'utf8'));
      const added = await admin.import(vouchers, new VoucherCipher(config.voucherKey));
      console.log(`Added ${added} of ${vouchers.length} vouchers; the rest were already in stock.`);
    } else if ((command === 'approve' || command === 'reject') && argument) {
      const done = command === 'approve' ? await admin.approve(argument) : await admin.reject(argument);
      if (!done) throw new Error('No winner with this ID is waiting for approval.');
      console.log(command === 'approve' ? 'Approved.' : 'Rejected.');
    } else {
      console.log(USAGE);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
