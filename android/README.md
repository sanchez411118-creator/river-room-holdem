# 构建 River Room 安卓版

此目录包含 Android 原生入口、清单、图标和 WebView 兼容层。打包时直接读取仓库根目录的游戏代码和立绘。最低系统为 Android 8.0。

1. 准备 Node.js 22 或更新版本和 JDK 17 或更新版本，设置 `JAVA_HOME`。
2. 在 Android SDK 中安装 `platforms;android-36` 和 `build-tools;36.0.0`，设置 `ANDROID_HOME`。非标准的 SDK 布局可用 `ANDROID_BUILD_TOOLS` 指定构建工具目录，并用 `ANDROID_JAR` 指定平台的 `android.jar`。
3. 在本目录运行以下命令。

```sh
npm ci
npm run build
```

默认输出为 `build/River Room-unsigned.apk`，需要签名后才能安装。脚本会校验包名、版本、启动 Activity 和 ZIP 对齐。打包时会下载固定版本的 PeerJS 直连兼容库和许可并校验摘要。离线构建可以用 `RIVER_PEER_CACHE` 指向事先下载的 `peerjs.min.js`、`PeerJS-LICENSE.txt` 所在目录。首次安装 npm 依赖仍需网络或已经填充的 npm 缓存。

构建会对照 APK 的本地文件头、中央目录和暂存资源，逐项核对资源路径与文件内容。也可以单独运行 `java VerifyApkAssets.java "River Room.apk"` 检查已下载 APK 的路径及启动文件。

## 签名构建

通过环境变量提供自己的 `RIVER_KEYSTORE`（密钥库路径）、`RIVER_KEY_ALIAS` 和 `RIVER_STORE_PASS`。密钥密码与库密码不同时，还须设置 `RIVER_KEY_PASS`。再次运行 `npm run build`，将得到经过 v2、v3 签名校验的 `build/River Room.apk`。可选变量 `RIVER_SIGNER_SHA256` 用于核对预期证书指纹，`RIVER_APK_OUT` 用于指定输出目录。

覆盖安装必须使用与原安装包相同的签名。GitHub Releases 提供原签名的安装包。
