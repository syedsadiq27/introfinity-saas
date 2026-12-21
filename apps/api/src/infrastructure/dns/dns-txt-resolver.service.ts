import { resolveTxt } from 'node:dns/promises';
import { Injectable } from '@nestjs/common';

const DNS_TXT_TIMEOUT_MS = 5_000;

@Injectable()
export class DnsTxtResolver {
  async resolveTxtRecords(hostname: string): Promise<string[]> {
    const timeoutPromise = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('DNS TXT lookup timed out'));
      }, DNS_TXT_TIMEOUT_MS);
      timer.unref();
    });

    const records = await Promise.race([resolveTxt(hostname), timeoutPromise]);

    return records.map((chunks) => chunks.join(''));
  }
}
