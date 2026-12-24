# 参与开发

请准备 Node.js 20.19 或更高的受支持版本、npm 和包含 ffprobe、libx264 的 FFmpeg。运行 `npm ci` 安装锁定版本。开发命令与配置见 [README](README.md)。

## 提交前

1. 用原创或合成的素材复现问题。涉及生成接口时优先使用 `tests/mock.mjs`，避免要求贡献者提供真实密钥或使用 GPU。
2. 为改动补充测试。运行 `npm test` 和 `npm run build`。发布检查回归测试包含在 `npm test` 中。
3. 检查待提交文件，确认没有个人项目、本机配置、素材、凭据和日志。说明变更影响、验证结果和需要的迁移步骤。

## 源码包

```sh
npm run release:check
npm run release:source
npm run release:verify
```

第一步检查白名单中的源码。第二步在 `output/release/` 生成源码 ZIP 和 SHA-256 摘要。第三步将压缩包内每个文件与当前源码比对，并核对摘要。新增文件需要同步更新 `scripts/release.mjs` 的白名单。演示媒体由 `scripts/demo.mjs` 在本地生成。

若修改 `shared/cases.json`，请逐条确认示例文案可以公开分发。复核后用下列命令计算去除 JSON 排版差异的 SHA-256 摘要，再替换 `scripts/release.mjs` 中的演示摘要。

```sh
node -e "console.log(require('node:crypto').createHash('sha256').update(JSON.stringify(require('./shared/cases.json'))).digest('hex'))"
```

公开截图仅允许使用空工作区和本地生成的公开示例。请在更新 `docs/preview.png` 前检查完整画面，确认不含个人项目、私有地址、账号或密钥，再用 `shasum -a 256 docs/preview.png` 计算摘要并更新发布脚本。

检查会拦截常见的明文凭据、私网地址、用户目录、内嵌媒体和非标准依赖来源。自动检查无法判断任意文案的来源或授权，请人工复核示例、界面文案及外部链接。打包后在空目录解压，进入项目目录再运行 `npm ci`、`npm test` 和 `npm run build`，确认没有依赖本机文件。这些命令只在本地生成并检查源码包。

## 许可范围

本项目的原创代码、文档及示例生成脚本采用 [MIT 许可证](LICENSE)。用户项目、输入素材、生成内容、模型服务及权重不在该许可范围内。请仅提交有权按项目许可分发的内容。

源码包不捆绑 npm 依赖或 FFmpeg。第三方软件保留各自的许可。可在 `package-lock.json` 查看依赖元数据，在 `npm ci` 后检查各包自带的许可和声明文件。例如 `node_modules/lucide-react/LICENSE` 同时列出了 Lucide 和 Feather 的声明。分发编译产物前，请核对其中包含的第三方组件和适用声明。

## 自动验证和发布

[GitHub Actions 工作流](.github/workflows/verify.yml) 在推送到 main、创建或更新合并请求、手动运行和推送 `v*` 标签时，用 Node.js 22 和 FFmpeg 验证安装、Compose 配置、构建、测试、源码包清单和 SHA-256 摘要。

仅推送与 `package.json` 完全一致的版本标签（例如 `v1.14.0`）并通过所有检查后，发布任务才会使用仓库写权限创建 GitHub Release。该任务只下载已校验的源码包与摘要，不执行源码。分支推送、合并请求与手动运行均不会发布。确保仓库允许 Actions 创建 Release，不需要设置模型密钥。

团队版增量包与迁移工具包由维护者另外上传。用 `npm run import:kit` 和 `npm run upgrade:kit` 生成文件，执行 `node scripts/upgrade-kit.mjs --verify`，复核包内文件和许可。提交前同步 `scripts/update.sh` 的目标版本与官方升级包 SHA-256。打标签后仅附加该版本的 `*-import-kit.zip`、`*-upgrade-from-1.18.0.tar.gz` 和相应两份校验文件，检查下载内容与脚本匹配。不要上传整个输出目录。

GitHub 自动提供的仓库源码归档包含该标签下的所有跟踪文件。请只在公开源码仓库打标签，提交前先核对文件，不能依赖打包脚本替你筛选 Git 历史。

## 版本号

版本号采用 `主版本.次版本.修订版本`。按这次对外发布包含的最高级别改动决定，只升一次。日常提交、改文档和内部测试无需逐次改号。

| 改动 | 升位 | 示例 |
| --- | --- | --- |
| 修复已有功能、纠正样式、修复兼容问题，不改变既有行为约定 | 第三位，patch | 1.7.0 → 1.7.1，例如修复定稿后刷新显示错误 |
| 新增兼容功能、操作入口、可选配置或兼容旧工程的新字段 | 第二位，minor，第三位归零 | 1.7.1 → 1.8.0，例如增加整集审片工具 |
| 移除既有接口、强制手工迁移旧画布或改变已有 API 契约 | 第一位，major，后两位归零 | 1.8.2 → 2.0.0，附迁移与回退说明 |

在开发目录运行 `npm version patch --no-git-tag-version` 或 `npm version minor --no-git-tag-version`，同步包清单和锁文件，再更新 [更新记录](CHANGELOG.md)。用户界面从包清单读取版本号。发布脚本会校验三处版本一致。确认测试及源码包后，在独立公开仓库中提交并打同号标签。含多项兼容功能的 1.7.0 也包含修复，发布前修正的问题无需另发 1.7.1。
