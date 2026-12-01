# 发布

三个通道，按顺序做。前两步要外网和凭据，第三步只是登记。

## 0. 先跑一遍自检

```powershell
cd <仓库根>
node test/smoke.mjs          # 期望 ALL PASS
npm pack --dry-run           # 看清单里有没有不该进包的东西
```

## 1. Git

仓库名建议 `dsh-superagent`。`-Owner` 换成你自己的 GitHub 账号。

```powershell
$env:HTTPS_PROXY='http://<proxy>:<port>'    # 代理不通就清空，走直连
cd <仓库根>
git init -b main
git add -A
git commit -m "feat: dsh-superagent 0.1.0"
gh repo create <Owner>/dsh-superagent --public --source . --push
```

## 2. npm（市场从这里装）

```powershell
npm login
npm publish --access public
```

`npm publish` 会跑 `prepublishOnly`？本包没有，直接发。发完确认：

```powershell
npm view @omegalab/dsh-superagent version
```

包必须带 `dsh.bundle.patch` 声明，市场才认它作插件——`package.json` 里已经有了。

## 3. 登记到市场目录

DSH 的市场（`dsh-community-market`）本身不托管代码：它从目录源发现插件，再回 npm 官方 registry 校验同名包、精确版本和 `dsh.bundle.patch`。所以第 2 步做完，市场才能装到它。

目录源有两条路：

| 通道 | 做法 | 代价 |
|---|---|---|
| DSH 1024Store | 向 [awesome-deepseek-harness-plugins](https://github.com/imsai-sh/awesome-deepseek-harness-plugins) 提 PR，登记 npm 包名与仓库地址 | 需人工合并，慢 |
| dshfind / dshmarket | 在 [dshfind.com](https://dshfind.com) 或 [dshmarket.com](https://dshmarket.com) 按站点指引提交 | 各家规则不同 |

也可以只发第 2 步：用户在市场的「自定义来源」里填你自己的 JSON，或直接用 `dsh plugin add @omegalab/dsh-superagent` 装。

## 4. 发布前检查清单

- [ ] `package.json` 的 `repository` 指向真仓库（`npm` 页面和市场的去重都靠它；`publish.ps1` 会按 `-Owner` 自动写入）
- [ ] `files` 白名单没漏 `stack/`，也没多带 `.profile-backups/`
- [ ] 仓库里没有 `~/.dsh` 数据、没有 token、没有本机绝对路径
- [ ] README 截图在 `docs/` 里，且是合成数据
- [ ] 版本号在 `package.json` 与 git tag 一致

## 5. 一条命令

```powershell
.\publish.ps1 -Owner <你的 GitHub 账号> -Proxy http://<proxy>:<port>
```

它依次跑自检、建仓推送、`npm publish`，最后打印市场登记入口。`-DryRun` 只走流程不发东西；`-SkipGit` / `-SkipNpm` 跳过对应段。