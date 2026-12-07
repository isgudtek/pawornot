import {readFileSync} from 'node:fs'

const {version} = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)
const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
process.stdout.write(JSON.stringify(`build ${stamp}Z · v${version}`))
