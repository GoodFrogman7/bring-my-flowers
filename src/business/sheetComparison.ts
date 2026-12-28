import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { DeliveryWorkbook, parseDeliveryBytes } from './sheetTables';
export * from './sheetTables';

export function readDeliveryWorkbook(file:string,options:{date?:string;sheetName?:string}={}):DeliveryWorkbook {
  const full=fs.realpathSync(file);const bytes=fs.readFileSync(full);const stat=fs.statSync(full);
  return parseDeliveryBytes(bytes, {
    path:full, filename:path.basename(file), sha256:createHash('sha256').update(bytes).digest('hex'),
    sizeBytes:bytes.length, modifiedUtc:stat.mtime.toISOString()
  }, options);
}
