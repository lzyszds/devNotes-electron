export const DESKFLOW_VERSION = '1.27.0'
export const SING_BOX_VERSION = '1.14.2'

// 随版本核对上游 Release 的 size 和 digest；客户端不信任下载源提供的校验值。
export const coreAssets: Record<string, { size: number; sha256: string }> = {
  'deskflow-1.27.0-macos-arm64.dmg': { size: 29145871, sha256: 'dd21e79e566314394214906d3338c505d337af536fc580c022ee3fadffad0c97' },
  'deskflow-1.27.0-macos-x86_64.dmg': { size: 27967013, sha256: '8aca3c77a1b16b9a3d6b8a380e5e38a0e6abf6d241bb32dcf3cf8b67abbff5d8' },
  'deskflow-1.27.0-win-arm64-portable.zip': { size: 17841255, sha256: '86d9a02f9f2f747023de7f9808065bf4d7f922ffde67c7308061a5865d367ac2' },
  'deskflow-1.27.0-win-x64-portable.zip': { size: 18670420, sha256: '8d19004cc3625623489d96580c1b58fd13ee78185689907fd4478595f93fab9a' },
  'sing-box-1.14.2-darwin-arm64.tar.gz': { size: 29161521, sha256: '925c5382eca8492b0150f868a6db20b18290a38700e621724b3703fd453e032d' },
  'sing-box-1.14.2-darwin-amd64.tar.gz': { size: 31480803, sha256: 'b0bfb0dc70a5fc708710b9f5ea98b9ee76d40fa4169928d25d73edc4331df2fe' },
  'sing-box-1.14.2-windows-amd64.zip': { size: 32857903, sha256: 'c2d8bfff918755808781dfdeeb8581b6c91eb3a243d9a7b55483cfc0c0684d32' },
  'sing-box-1.14.2-windows-arm64.zip': { size: 29420921, sha256: '2bb467039310452380958b821983d5bb4f78fb70a2583914e4bea8b011582b64' },
  'sing-box-1.14.2-windows-386.zip': { size: 26666342, sha256: '745b3ae034972244396414a54a1518aaa46fa55b6b9c4690dc7a4c2b71bac69b' },
  'sing-box-1.14.2-linux-amd64.tar.gz': { size: 31680686, sha256: 'a684484d7477d1437282ee411f4d131d0340aaad60a7868841ebd5d87dd8a0c6' },
  'sing-box-1.14.2-linux-arm64.tar.gz': { size: 29102159, sha256: 'b43a1fb1bda131c6653576741ce527eb2bdeab7c9308ca90ee8b972abb7e4a7f' },
  'sing-box-1.14.2-linux-386.tar.gz': { size: 25797453, sha256: '041389d19756e40709516ee22fe6dcc2a9d7043439dd062ca486231bde8417cf' },
  'sing-box-1.14.2-linux-armv7.tar.gz': { size: 25317612, sha256: '1e2700de1cca1b58d410abc0ead40b595aa26ebe4812e0475311228d3e688db4' },
}
