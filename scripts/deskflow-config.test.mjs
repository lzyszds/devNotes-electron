import assert from 'node:assert/strict'
import test from 'node:test'
import * as mod from '../electron/deskflow/configBuilder.ts'

const sampleConfig = {
  role: 'server',
  computerName: 'MacBook Pro.local',
  port: 24800,
  bindInterface: '',
  remoteHost: '192.168.1.20',
  peers: [
    { direction: 'right', name: 'WIN-DESKTOP', aliases: ['192.168.1.88'], modifierPreset: 'mac-to-win' },
    { direction: 'left', name: 'Linux Box', aliases: [], modifierPreset: 'default' },
  ],
  enableClipboard: true,
  clipboardSizeKb: 3072,
  tlsEnabled: true,
  preventSleep: true,
  relativeMouseMoves: false,
  enableSwitchDelay: true,
  switchDelayMs: 250,
  invertYScroll: false,
  invertXScroll: false,
  languageSync: true,
  customBinaryPath: '',
}

test('sanitizeScreenName removes .local and unsafe chars', () => {
  assert.equal(mod.sanitizeScreenName('MacBook Pro.local'), 'MacBook-Pro')
  assert.equal(mod.sanitizeScreenName('  my:pc/01  '), 'my-pc-01')
  assert.equal(mod.sanitizeScreenName('   ', 'fallback-host'), 'fallback-host')
})

test('buildServerTopologyConf generates bidirectional links and modifier swaps', () => {
  const conf = mod.buildServerTopologyConf(sampleConfig)
  assert.match(conf, /section: screens/)
  assert.match(conf, /\tMacBook-Pro:/)
  assert.match(conf, /\tWIN-DESKTOP:\n[\s\S]*\t\tsuper = ctrl\n\t\tctrl = super/)
  assert.match(conf, /section: aliases\n\tWIN-DESKTOP:\n\t\t192\.168\.1\.88/)
  assert.match(conf, /\tMacBook-Pro:\n\t\tright = WIN-DESKTOP\n\t\tleft = Linux-Box/)
  assert.match(conf, /\tWIN-DESKTOP:\n\t\tleft = MacBook-Pro/)
  assert.match(conf, /\tLinux-Box:\n\t\tright = MacBook-Pro/)
  assert.match(conf, /\tclipboardSharing = true/)
  assert.match(conf, /\tswitchDelay = 250/)
})

test('buildDeskflowSettingsIni normalizes Windows paths to forward slashes', () => {
  const ini = mod.buildDeskflowSettingsIni(sampleConfig, {
    serverTopologyConfPath: 'C:\\Users\\demo\\AppData\\Roaming\\devNotes\\deskflow-core\\deskflow-server.conf',
    tlsCertPath: 'C:\\Users\\demo\\AppData\\Roaming\\devNotes\\deskflow-core\\tls\\deskflow.pem',
  })
  assert.match(ini, /^\[core\]/m)
  assert.match(ini, /^computerName=MacBook-Pro$/m)
  assert.match(ini, /^port=24800$/m)
  assert.match(ini, /^externalConfig=true$/m)
  assert.match(ini, /^externalConfigFile=C:\/Users\/demo\/AppData\/Roaming\/devNotes\/deskflow-core\/deskflow-server\.conf$/m)
  assert.match(ini, /^tlsEnabled=true$/m)
  assert.match(ini, /^certificate=C:\/Users\/demo\/AppData\/Roaming\/devNotes\/deskflow-core\/tls\/deskflow\.pem$/m)
})
