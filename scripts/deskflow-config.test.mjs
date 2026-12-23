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

test('buildServerTopologyConf generates links and options without legacy screens/aliases sections', () => {
  const conf = mod.buildServerTopologyConf(sampleConfig)
  assert.doesNotMatch(conf, /section: screens/)
  assert.doesNotMatch(conf, /section: aliases/)
  assert.match(conf, /section: links\n\tMacBook-Pro:\n\t\tright = WIN-DESKTOP\n\t\tleft = Linux-Box/)
  assert.match(conf, /\tWIN-DESKTOP:\n\t\tleft = MacBook-Pro/)
  assert.match(conf, /\tLinux-Box:\n\t\tright = MacBook-Pro/)
  assert.match(conf, /section: options\nend/)
})

test('buildDeskflowSettingsIni normalizes Windows paths and emits [computer_*] sections for server', () => {
  const ini = mod.buildDeskflowSettingsIni(sampleConfig, {
    serverTopologyConfPath: 'C:\\Users\\demo\\AppData\\Roaming\\devNotes\\deskflow-core\\deskflow-server.conf',
    tlsCertPath: 'C:\\Users\\demo\\AppData\\Roaming\\devNotes\\deskflow-core\\tls\\deskflow.pem',
  })
  assert.match(ini, /^\[core\]/m)
  assert.match(ini, /^computerName=MacBook-Pro$/m)
  assert.match(ini, /^port=24800$/m)
  assert.match(ini, /^externalConfig=true$/m)
  assert.match(ini, /^externalConfigFile=C:\/Users\/demo\/AppData\/Roaming\/devNotes\/deskflow-core\/deskflow-server\.conf$/m)
  assert.match(ini, /^win32KeepForeground=false$/m)
  assert.match(ini, /^tlsEnabled=true$/m)
  assert.match(ini, /^enableClipboard=true$/m)
  assert.match(ini, /^certificate=C:\/Users\/demo\/AppData\/Roaming\/devNotes\/deskflow-core\/tls\/deskflow\.pem$/m)
  assert.match(ini, /^\[computer_MacBook-Pro\]\nname=MacBook-Pro\nhalfDuplexCapsLock=false/m)
  assert.match(
    ini,
    /^\[computer_WIN-DESKTOP\]\nname=WIN-DESKTOP\naliases=192\.168\.1\.88\nhalfDuplexCapsLock=false\nhalfDuplexNumLock=false\nhalfDuplexScrollLock=false\nmodifierCtrl=super\nmodifierSuper=ctrl$/m,
  )
  assert.match(ini, /^\[computer_Linux-Box\]\nname=Linux-Box\nhalfDuplexCapsLock=false$/m)
  assert.doesNotMatch(ini, /\[computer_Linux-Box\][\s\S]*?aliases=/)
})

test('buildDeskflowSettingsIni deduplicates colliding aliases and omits [computer_*] in client mode', () => {
  const dupConfig = {
    ...sampleConfig,
    peers: [
      { direction: 'right', name: 'WIN-DESKTOP', aliases: ['192.168.1.88', 'MacBook-Pro', 'Linux-Box', '192.168.1.88'], modifierPreset: 'default' },
      { direction: 'left', name: 'Linux Box', aliases: ['192.168.1.88', 'linux-alias'], modifierPreset: 'default' },
    ],
  }
  const serverIni = mod.buildDeskflowSettingsIni(dupConfig, {
    serverTopologyConfPath: '/tmp/deskflow-server.conf',
    tlsCertPath: '/tmp/deskflow.pem',
  })
  assert.match(serverIni, /^\[computer_WIN-DESKTOP\]\nname=WIN-DESKTOP\naliases=192\.168\.1\.88$/m)
  assert.match(serverIni, /^\[computer_Linux-Box\]\nname=Linux-Box\naliases=linux-alias$/m)

  const clientIni = mod.buildDeskflowSettingsIni({ ...sampleConfig, role: 'client' }, {
    serverTopologyConfPath: '/tmp/deskflow-server.conf',
    tlsCertPath: '/tmp/deskflow.pem',
  })
  assert.doesNotMatch(clientIni, /^\[computer_/m)
})

test('buildDeskflowSettingsIni writes [core] coreMode for the Windows daemon (1 = client, 2 = server)', () => {
  const serverIni = mod.buildDeskflowSettingsIni(sampleConfig, {
    serverTopologyConfPath: '/tmp/deskflow-server.conf',
    tlsCertPath: '/tmp/deskflow.pem',
  })
  assert.match(serverIni, /^coreMode=2$/m)

  const clientIni = mod.buildDeskflowSettingsIni({ ...sampleConfig, role: 'client' }, {
    serverTopologyConfPath: '/tmp/deskflow-server.conf',
    tlsCertPath: '/tmp/deskflow.pem',
  })
  assert.match(clientIni, /^coreMode=1$/m)
})
