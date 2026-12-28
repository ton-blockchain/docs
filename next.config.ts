import { writeFileSync } from 'node:fs';
import staticConfig from './next.config.static';
import vercelConfig from './next.config.vercel';

const requestedConfig = process.env.NEXT_CONFIG === 'vercel' ? vercelConfig : staticConfig;
const month = new Date().getUTCMonth();
requestedConfig.env = {
  ...requestedConfig.env,
  HOME_SNOW: month === 11 || month < 2 ? '1' : '0',
};
console.log(requestedConfig.env);
writeFileSync('./public/.well-known/build', requestedConfig.env?.NEXT_BUILD_TYPE ?? 'unknown');
export default requestedConfig;
