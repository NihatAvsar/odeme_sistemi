// Use one server-side env file for the API, Prisma CLI and operational commands,
// independently of which directory the operator runs npm from. Process env wins.
import {config} from 'dotenv';
import {fileURLToPath} from 'node:url';
config({path:fileURLToPath(new URL('../../.env',import.meta.url)),override:false});
