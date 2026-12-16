## 1.11.42 (2026-12-16)

- 性能：观察器（MutationObserver）从「每 12ms 全量扫描 body」改成按新增节点局部处理 + 兜底阈值（一次新增 >8 个节点才整页一次），`tickThumb` 幂等守卫（每张图只写一次 `dataset.dshIgTile`）、`ensureSwitches` 250ms 节流；彻底解决打字/滚动/渲染时主线程被插件扫描拖卡的问题。
- 灯箱：⌖ 定位改为「精确路径 → 文件名含序号+扩展名 → 序号兜底」三级匹配并居中显示，命中即停、显示「第 N 轮 · 第 M 张」；新增「⊞ 全部图片」缩略图墙（本会话含已卸载历史图，点缩略图直接打开/跳转，不动正文的 3/4/5 列缩略图功能）；「☷」按时间翻看本会话全部图片；新增「复制路径/复制图片」与「另存」。
- 截图套件：输入框旁相机按钮可框选 DSH 界面区域或整窗截图，带箭头/矩形/画笔/序号标注与连续截图（追加不替换）直接进输入框。
- 文档/发布：适配最新 DSH 内核 0.3.0-rc.2；新增 25 MB 实机演示 GIF（docs/images/lightbox-demo.gif）作市场第一图，screenshots.json 首位；package.json 描述更新为截图套件 / 图片定位 / 会话历史图片缩略图墙等。

## 1.11.40 (2026-12-16 · 卡死真凶根治版)
- **彻底移除 MutationObserver 对 `attributes/class` 的观察**：这就是「点一下卡十几秒」的真正死环——本插件自己大量写 className（`enhance` 加 `dsh-ig-img`、`tickThumb` 加 `dsh-ig-tile`、`applyGalleries` 加 `dsh-ig-gallery`），只要 observer 观察 class，每写一次 class 就触发一次回调→再扫描→再写 class，主线程被撕成 12ms 一片。1.11.37 的「90ms 自写静默窗口」只是压速、没断环（而且 1.11.37 新加的 `scheduleObserverRetry()` 会在 28ms 后绕过节流强制整页 `enhance(document.body)`，反而是最狠的加速器）。本版把 observer 改成**只观察 `childList`**：写 class 永远不再触发回调，环从根上不存在。
- 删除 `scheduleObserverRetry()`（绕过 `OBS_GATE`/`scanBudget` 的强制补扫）与整套 `notifySelfDomWrite/selfWriteSilent` 死代码、以及只为 attributes 分支服务的 `classVictims` 分支。
- 类恢复策略改为纯 childList + 后台 sweep：React 重渲染抹掉我们的 class 时，由每 3s 一次的后台 sweep（`isChatImage` 判未处理则整页补）在 ≤3s 内重新加上，视觉无感；保留 `scanBudget` 60 次/秒熔断兜底。
- 行为不变：定位/灯箱/缩略图/隐藏四项功能与 1.11.39 等价。

## 1.11.38 (2026-12-16)
- 修「窗口太宽时轮次条不显示 → 点 ⌖ 直接提示『没找到左侧轮次栏』」：轮次条是 `@container (width<48px/74px)` 隐藏的虚拟化组件，宽窗口下 `button[data-index]` 不渲染。现在 `findTurnRail()` 找不到时改走 DSH 官方 sessions API：`ctx.sessions.binding(sid).session.loadThrough(entry.__seq)` 后台把历史加载到该图所在 seq，再滚到 `[data-chat-turn=turn]` 行并用同一套精确 match / 全序 seq 命中逻辑定位居中 —— 不再要求轮次条可见。
- 诊断新增 `guide-bg-load` 事件。

## 1.11.37 (2026-12-16 · 卡死修复版)
- **修「打开灯箱/切缩略图后整个界面卡十几秒、点不动」**：根因 = MutationObserver 带着 `attributes:true` 观察 `class`，而我们自己 `enhance()`（写 `dsh-ig-img`）、`tickThumb`（写 `dsh-ig-tile`）、`applyGalleries`（写 `dsh-ig-gallery`）每写一次 class 就触发一次回调再回到 `enhance()` —— write→observe→scan→write 无线成环，主线程被 12ms 节拍撕碎。现在：每次自写后开一个 90ms 的「自写静默窗口」（`notifySelfDomWrite()`/`selfWriteSilent()`），窗口内到达的、且目标仍带归属类（`dsh-ig-img/tile/gallery/tilewrap/thumbs`）的 attributes 型突变直接丢弃（`__dshIgLoopGuard.selfWriteSkipped` 计数）；目标丢了类的（React 重渲染抹类）仍放行恢复。窗口只有 90ms，远短于旧 `suppressObserver` 的 400~1200ms，不误伤新图渲染。
- **修「点了定位后我已滚走，它又自己跳回来」+ 主线程不空转**：`centerElementEase` 从「最多 20 次 setTimeout(50/90ms) + 5 条固定延迟（200/500/900/1400/2000ms）+ onload 再 step」收敛为最多 6 帧 `requestAnimationFrame`（约 100ms 收尾），删掉全部定时器尾巴；收敛后不再每隔 50ms 读 rect 强制回流。
- 遥测挂 `window.__dshIgLoopGuard`（selfWriteSkipped / lastScanAt），排查用。

## 1.11.37 (2026-12-16 · 跳转中胶囊)
- 新增「跳转中」胶囊提示（`.dsh-ig-navcap`，顶部居中圆角胶囊 + 转圈小圈）：点 ⌖ 进入 `guideToTurnAndLocate` 时显示「正在跳转会话中图片位置…（第 N 轮）」，点完轮次栏后改成「已跳到第 N 轮，正在等这张图渲染出来…」，`finish` / 超时 / 找不到轮次栏时自动收起。免得分不清是卡死还是还在跳转。

## 1.11.36 (2026-12-16)
- 修「点 ⌖ 落到上一张 / 错图」：根因 = 轮内序 `__ordInTurn` 取 DOM 第 N 张大图，而 DSH 页面上同一张图会渲染多份副本（消息列表 + 轮次快照 + 缩略条）且 DOM 顺序 ≠ 图库顺序，于是 `imgs[ord]` 命中到别的图。现在改为按**全会话图库 seq 全序（`__seqIdx`）认图**：同 seq 多份副本去重（优先带 alt 正文原名那份、其次面积大那份），找不到就 `return null` 让轮询继续等，**绝不回退到别的图**。`guide-hit` 日志 `how` 由 `ord` 改为 `seq`。

## 1.11.34 (2026-12-15)
- 修「虚拟列表滚动/流式新增的图没有灯箱放大、灯箱里图片数少」：`enhance()` 末尾原来对整页 `suppressObserver(400)`，写完类名后 400ms 内 MutationObserver 的回调被整段丢弃——那段时间里滚进视口的图/流式新图都不会被增强、也不会进图库。现改为 `suppressObserver(30)`（只躲开自己这轮写类名），并在观察器回调入口加 `OBS_GATE_MS=12` 的观察节流兜底防 write→observe→scan 成环；`scanBudget(60/s)` 仍是最后一道闸。
- 顺带修正注释里「3ms」的笔误为 12ms。
## 1.11.33 (2026-12-15)
- 整窗截图快捷键由 Ctrl+Shift+D 改为 **Ctrl+Shift+Z**（避让 Web Free 的快捷键冲突）；同步更新截图按钮 tooltip 与注释。

## 1.11.32 (2026-12-15)
- 修「定位到了但没居中」：centerElementEase 除了 scrollIntoView 之外，每步再调 centerStep 按真实滚动容器做精确残差补偿（虚拟列表里浏览器原生只把元素滚进视口，不保证正中）。

## 1.11.31 (2026-12-15)
- 修「点 ⌖ 后没反应 / 一直不动」：上一版把全会话序列挂在 entry.__ALL 上形成循环引用，JSON.stringify 抛错被吞、且锚点方向判定拿不到序列。改为模块级 IG_SEQ_LIST 持有，诊断与逐屏扫描恢复正常。
- 修「点 ⌖ 后滚动引擎还没动」：轮次栏只把该轮「起点」滚进视口、且图像是懒渲染（每屏才建），现在 poll 每 100ms 精确匹配 + 每 350ms 逐屏向下/向上按锚点方向扫一屏，命中即居中并闪一下。

## 1.11.30 (2026-12-15)
- 修「有时点图不是灯箱、多试几次又好了」：全局图片点击兜底的接管判据中加入 isInConversation(t) —— React 重渲染抹掉 dsh-ig-img class 时，只要图片还在对话消息容器里仍会被接管。
- 修「显示全部图片（☷/⊞）定位不准」：废弃 ordMatchInTurn 的「按轮内序号硬取第 O 张大图」乱猜逻辑，改为锚点法 —— 用 DOM 中已渲染大图的 path/附件 id/文件名对应到全会话图片序列（按 host seq 排序）的位置，决定逐屏扫描的方向；轮次栏点完后每 ~350ms 向下/向上扫一屏（最多 40 屏，到边反向再试），命中即居中。精确匹配（路径/附件 id/文件名）始终优先。
## 1.11.29 (2026-12-15)
- 修「网格上层白色痕迹」：撤回 1.11.26/27 的 `body.dsh-ig-has-titlebar .dsh-ig-grid-overlay { top: 32px }` 让位规则——那 32px 让给了系统标题栏但露出了宿主浅色底的一条白痕。网格覆盖层恢复 `inset: 0` 全屏盖住；顶栏 `.dsh-ig-grid-head` 的 padding-top 回到 `calc(10px + 40px)`，深色底会把最上方那条白色盖住、同时让开窗口的最小化/最大化/关闭按钮。
- 「↩ 返回上一步」按钮从左侧挪到右侧：头部 DOM 顺序改为「标题在前、按钮在后」，按钮加 `margin-left: auto` 右对齐。

## 1.11.28 (2026-12-15)
- 修「点图片偶尔打开的是宿主自带的图片预览，要关掉再点一次才进灯箱」：根因是宿主 React 重渲染会换掉图片 DOM 节点，旧节点上的 click 监听随节点销毁、新节点还没被 enhance 绑定 → 点击穿透到宿主原生预览。新增 document 级捕获阶段兜底 `bindGlobalImageClickFallback()`：任何对话区图片（含刚被换的新节点）被点到时先展开折叠块，再直接 `groupFor → open` 进灯箱；灯箱/截图浮层期间不接管。

## 1.11.27 (2026-12-15)
- 网格顶栏只保留**左侧一个**「↩ 返回上一步」按钮（删掉右上角重复的 ↶/✕ 两个按钮，消除冲突）；标题文字跟在按钮后面左对齐。
- 最上侧颜色与系统统一：桌面端（Electron）网格覆盖层改为从系统标题栏下方开始（ody.dsh-ig-has-titlebar .dsh-ig-grid-overlay { top: 32px }），最上方那条留给系统窗口标题栏——颜色、最小化/最大化/关闭按钮保持系统原样，不再被深色网格盖住。
- 顶栏 padding 由 calc(10px + 40px) 还原为普通 10px 14px（因为覆盖层已整体下移，无需再内部留 40px）。
## 1.11.26 (2026-12-15)
- 修「灯箱缩略图网格的标题栏被窗口顶部右上角的最小化/最大化/关闭按钮盖住」：网格顶栏 padding-top 改为 calc(10px + 40px)（让出桌面端标题栏 40px），标题与「返回上一步」按钮下移到安全区。
- 新增「↩ 返回上一步」按钮（顶栏右上，紧挨 ↑ 图标按钮），点它关闭网格回到灯箱大图界面（不关整个灯箱）；**网格打开时按 Esc 也只关网格回灯箱**，不会把整个灯箱关掉。
- 网格全屏 position:fixed; inset:0; z-index:10002（此前已修），点格子切图索引错位修正保留。
## 1.11.25 (2026-12-14)
- 修「灯箱里看不到全部图片缩略图网格（只弹『读取会话图片失败 / 这个会话里还没有图片』）」：⊞「全部图片」现在**先用灯箱里已载入的这一套图（底部 1/N，通常即本会话全量）立刻铺出缩略图网格**，再后台尝试拉全量覆盖；拉取失败也不再一片空白或报错。33 张会一次性铺满，点任意缩略图即在灯箱内放大查看，再点 ⌖ 定位正文。

## 1.11.24 (2026-12-14)
- 撤销 1.11.23 的「逐屏自动滚动」：该逻辑在目标未立即命中时会让页面不停往下跳，体验不可接受。已恢复为**不自动滚动**：跳转后只在已加载出来的该轮 DOM 里按「本地路径 / 轮内顺序」精确命中，命中即居中；命中不到就提示「已跳到第 N 轮，请在本轮内查看」，绝不反复滚动。
- 提示补充引导：本会话全部图片请用工具栏 ⊞「全部图片」——在灯箱内点缩略图即**就地放大查看**（不会跳正文、100% 准）。

## 1.11.23 (2026-12-14)
- 修「全部图片网格/全会话图库点 ⌖ 仍跳到该轮开头（首条消息）」：轮次栏只把「该轮起点」滚进视口，一个大轮里图片很多时目标图在轮中间、起点那几张先渲染→定位失败。现在轮次跳转成功后，沿会话主滚动区逐屏向下扫描（每 ~350ms 一屏、最多 40 屏），边扫边按「路径 / 轮内顺序」匹配，命中即居中——不再停在轮次起点。
- 精确优先不变：正文已渲染图的 ⌖ 仍走 jumpToSource 直接命中。

## 1.11.22 (2026-12-14)
- 采纳「先定位轮次、再按该轮照片发送顺序取第 N 张」的思路：图库条目在构建时记录「该轮第几张 / 该轮共几张」（`__ordInTurn` / `__turnTotal`，按 host 返回=发送到正文的先后顺序）。
- 定位时：路径/文件名精确匹配不到，就回退到「轮内顺序」——跳转到该轮后，取最靠近视口中央且含大图的消息块，按 DOM 顺序数到该轮第 N 张并居中；仍取不到才提示，绝不乱跳到别的轮。

## 1.11.21 (2026-12-14)
- 加固「深历史（上百轮以前）」定位：目标图不在当前 DOM 时，改为按目标轮索引在左侧轮次栏「滚动加载该轮按钮 → 点击跳转」，等待由 6 秒延长到 12 秒，并朝目标方向补滚，直到该轮渲染出来再精确找图。
- 保留 1.11.20 的「先就地直接定位、命中不到才走轮次栏」主线；命中不到仍绝不就近乱跳。

## 1.11.20 (2026-12-14)
- 修「点想要的图，定位却跳到这次对话的首句位置」：
  · 根因：旧逻辑一律先点左侧轮次栏去"加载该轮"，而点击轮次栏会让 DSH 跳到该轮起点/会话首句，再想滚到具体图已来不及。
  · 改为**先就地直接定位**——目标图此刻已在本会话 DOM 里渲染时，直接对这张图 `scrollIntoView` 居中，完全不碰轮次栏。只有目标图不在 DOM（更早、已折叠的历史图）时，才回退到"点轮次栏加载该轮 → 轮询精确找图"。
  · 顺带保留 1.11.19 的：命中不到绝不就近乱跳、浏览器原生居中 + 多帧迟到校正、定位前还原全尺寸。

## 1.11.19 (2026-12-14)
- ⌖ 定位「完全不准」专项修复（依据 `.dsh\image-gallery-diag.log` 实测：曾出现 guide-near 就近落到完全无关的另一张照片）：
  · 删除「就近挑一张大图」的兜底——命中不到时绝不再跳到别的图，最多提示「已跳到第 N 轮，请在该轮里找」。
  · 居中改用浏览器原生 `scrollIntoView`（由浏览器自行解析真正的滚动容器），不再手动猜容器而滚错地方；并加多帧迟到校正（200/500/900/1400/2000ms）覆盖官方「点轮次」那段平滑滚动的尾部，等它结束后再居中一次。
  · 定位前先把目标图所在消息块从「收成缩略图」模式还原成全尺寸，避免落到一格小缩略图。
  · 文件名 / 本地路径 / 附件 id 三类匹配保持不变。

## 1.11.18 (2026-12-14)
- ⌖ 定位落回“照片附近”：附件/上传图（无本地路径，正文只有 62×46 小缩略图）时，不再居中缩略图或消息文字处；改为“就近定位本轮正文大图（宽≥110px 过滤）”。
  · 有本地路径的图仍精确命中大图并居中（1.11.17 能力不变）。
  · 只匹配到小缩略图且附近没有大图时，才退回居中消息块。

## 1.11.17 (2026-12-14)
- 修 1.11.16 的回归「个别图定位到没有图片的文字处」：定位曾在附件小缩略图（62×46 这类
  图标）上命中，居中它 = 停在消息里的文字处。现在：
  · 匹配分三类按优先级：本地路径精确/包含（含从 src 现解析 api/file?path=）> 附件 id > 文件名；
  · 每类里都取「渲染面积最大」的那张，绝不再命中细小的附件缩略图；
  · 若最终只匹配到小缩略图（<110px 宽，多为未展开的上传附件），改为居中它所在的消息块，
    并在提示里说明"已定位到该图片所在的消息"。
- 关键修复：工具图（display_image 产出，src=…/api/file?path=…）之前 dataset 里没有本地路径，
  导致 ⌖ 匹配不到大图、误跳。现在匹配时直接从 src 现解析路径，工具图也能精确命中大图并居中。
- 其余（absFromUrl 支持 ?path=/file://、ResizeObserver 再校正、解析器支持空格/尖括号/HTML/
  相对/file://）保持。

## 1.11.16 (2026-12-14)
- 修「个别图点 ⌖ 不跳转」：
  · absFromUrl 现在同时解析 /images/?abs= 与 /api/file?path=（display_image 等工具产出的图
    之前抽不到本地路径 → 没有精确落点 → 不跳转/跳错），工具图也能正确定位。
  · sessionImgMatch 增加「文件名 basename」兜底：即使记录里 entry.name 为空、或页面路径与
    记录目录段不一致（不同用户名/盘符/斜杠），只要文件名相同就认作同一张图。
- 修「个别跳转不居中」：centerElementEase 增加 ResizeObserver 监听（折叠展开/图片解码/虚拟
  列表重排触发自动再校正）+ 迟到校正轮次加到 250/650/1100/1700ms，直到真正稳定。
- 补「总会话图片有遗漏」：markdown 解析支持含空格的路径、<...> 尖括号、HTML <img>、
  file:// 与相对路径（相对 cwd/主目录解析），显著减少漏收。
- 诊断增强：session-images 返回 debug.byKind/byRole，并把每次会话图库统计（SESSIMG …）写入
  ~/.dsh/image-gallery-diag.log，便于与页面 DOM 数量对比定位遗漏。

## 1.11.15 (2026-12-14)
- ⌖ 定位「轮次对了、但要的那张图不在正中、还得往下滑两张」根治：
  · 根因 A：精确匹配不到时，旧逻辑退回把「最靠近视口中心的图」居中——那往往不是你要的
    那张（同轮第 1 张），于是"居中到错图、目标图在下方两张"。现在**取消这个错误兜底**，
    持续等到目标图渲染（最长 6s），绝不拿错图当目标。
  · 根因 B：滚动容器判定取「第一个可滚动祖先」，会误选消息里的代码块/tool 输出等内层
    滚动元素 → 图片被滚进错误容器。改为取**滚动范围最大的可滚动祖先**（= 会话主滚动区）。
  · 居中补 250/650/1100ms 三轮迟到校正，抵消折叠展开/图片解码/虚拟列表重排后的位移。
  · 新增定位诊断：每次 ⌖ 把目标条码与页面图片信息写入 ~/.dsh/image-gallery-diag.log，便于
    按真实 DOM 精确修。
- 灯箱内「全部图片缩略图」入口显性化：按钮改名「全部图片」（⊞），title 写明是本会话全部图
  缩略图网格、点一张直接看 / ⌖ 定位；与正文「收成缩略图」是两套功能，互不影响。

## 1.11.14 (2026-12-14)
- 修复「打开较早的旧会话，点 ☷ / ▤ 看全部图却提示『这个会话里还没有图片』」：
  · 根因：客户端请求 `/api/image-gallery/session-images` **没有带 sessionId**，宿主只能
    按「磁盘上最近写入的 session 文件」兜底 → 命中的是正在写的最新会话，而非你正在查看
    的那个旧会话 → 解析到别的会话（图很少或为空）→ 显示"没有图片"。
  · 修复：客户端从 cordis `sessions` 服务快照取「当前主视图会话 id」
    （`retainedBy.mainView>0` 的那一项）并作为 `sessionId` 传给宿主；宿主据此精确匹配
    对应的 session.v4.jsonl.zstd。`exports.inject` 增加 `sessions`，`ctx.sessions` 注入。

## 1.11.13 (2026-12-14)
- ⌖ 定位「差一点、还要再滑两下」根治：
  · 根因：从 ☷ / ▤ 取到的全会话图条目漏带 `path` / `id` / `name`，`sessionImgMatch`
    读到的路径与附件 id 全为空 → 精确匹配永远落空 → 只能回退"最近视口中心的图"，
    于是定位偏、要再滑。
  · 修复：条目补齐 path/id/name；`sessionImgMatch` 增加**文件名包含式匹配**兜底，
    确保命中那张特定的图而不是"最近的图"。
  · 居中改为**多帧收敛**：先 instant 对齐一次，再反复量测 `getBoundingClientRect` 与
    滚动容器可视中心之差、补 `scrollTop`，并监听图片 `load` 后再校正一轮，抵消虚拟列表
    重排与图片解码后高度突变，最终图片正落在会话视口正中。连续定位加去重令牌，避免多轮
    互相拉拽。
- 新增「▤ 缩略图总览」：灯箱工具栏一键把**本会话全部图片**（含未渲染、更早历史）铺成
  缩略图网格一次看全；点任意缩略图直接在灯箱里放大查看，再点 ⌖ 定位到正文对应图。
  只读 session-images 数据，不碰正文 DOM。

## 1.11.12 (2026-12-14)
- ⌖ 定位修正：① 路径匹配统一斜杠、改为包含式匹配，解决"图其实已经显示、却仍提示
  没找到"；② 精确匹配不到时不再空等误报——该轮加载出图后，退而把最靠近视口中心的
  那张图**居中并高亮**（用户看到的就是它）；③ 定位后统一 `scrollIntoView block:center`
  居中显示，不用再上下滑。

## 1.11.11 (2026-12-14)
- ⌖ 定位增强：在 ☷ 全会话图库翻到的**较早历史图**（页面里还没加载），点 ⌖ 现在会
  自动滚到它所属的那一轮、**自动触发官方加载**该段历史，再在加载出来的内容里找到
  这张图滚过去并高亮——和普通 ⌖ 的落点一致，不用再自己去点左侧轮次栏。优先按本地
  绝对路径精确匹配目标图，其次按附件 id 匹配；4 秒内没精确定位则提示已加载到该轮。

## 1.11.10 (2026-12-14)
- 修复「☷ 全会话图库」只显示少数图片的问题。图库原先只收会话记录里的结构化图片
  附件（= 用户自己上传的图），漏掉了回复里展示过的图——它们是引用式 markdown
  `![图N][oodN]` 加 `[oodN]: 本地路径`。现在同时解析 assistant / tool 消息文本里的
  引用式与内联 markdown 图片，只收录本地文件确实存在的（跳过已删除/坏链），经新增
  的 `attachment?path=` 只读路由读取（限定 DSH 主目录/用户目录/当前工作目录、仅图片
  后缀、必须实际存在）。排序改为严格按 (time, seq)，与对话时间顺序一致。

## 1.11.9 (2026-12-14)

- ⌖ 定位升级（方案 B）：对全会话里翻出的、页面已卸载的老图，点 ⌖ 会关闭灯箱、把官方左侧「轮次栏」自动滚到该图所属的那一轮并闪烁高亮，用户点一下那个轮次点，DSH 就会自动加载那段历史并跳过去（点一下才加载、不全量加载，不卡）。仍在当前页面的图，⌖ 行为不变（滚到图并高亮）。
- 宿主 `session-images` 现为每张图补上所属轮次（assistant 消息的 data.turn 为权威；用户消息的图回填到紧随其后的那一轮），供 ⌖ 定位使用。

## 1.11.8 (2026-12-14)

- 新增「全会话图片库」：灯箱工具栏新增 ☷ 按钮，直接读本地会话文件（session.v4.jsonl.zstd）里该会话出现过的全部图片，按时间序装进同一个灯箱翻看——含更早历史、已被页面卸载的图也能看能翻，不依赖 DOM、按需加载不卡。
- 宿主新增两条只读路由：`/api/image-gallery/session-images`（解析会话文件→有序图片清单）与 `/api/image-gallery/attachment?id=sha256:...`（按 id 读本地附件返回）。
- 说明：进入全会话模式后，因老图不在页面中，⌖ 定位仍只对当前页面里已渲染的图有效。

## 1.11.7 (2026-12-14)

- 修 ⌖ 定位：关灯箱后布局会重排，改为等两帧再按图片本体居中滚动并高亮，减少"有时准有时不准"。
- 说明：更早的历史消息若已被 DSH 虚拟化卸载（不在页面里），点 ⌖ 无法定位——因为那几张图此刻根本不在 DOM 中。灯箱能翻的始终是"当前页面里加载着的图"。

## 1.11.6 (2026-12-14)

- 移除「左右 Ctrl 一起按」截整窗快捷键（实测不管用）。整窗截图仍可右键相机按钮或 Ctrl+Shift+D；框选仍可单击相机按钮或 Ctrl+Shift+X。

## 1.11.5 (2026-12-14)

- 稳定性回滚：撤掉「切系统全屏 + 整屏覆盖层」的截图实验（疑似与本机显卡/系统冲突，触发一次蓝屏），也撤掉后台剪贴板轮询。恢复为纯 DSH 窗口内的截图（框选 + 标注 + 连续），这条路是此前实测稳定的一套。
- 双 Shift 仍偶发失效，改为「左右 Ctrl 一起按」触发整窗截图（时间窗判定 + 失焦清零），更稳。
- 截 DSH 以外的窗口或整屏：请直接用系统截图（Win+Shift+S / QQ / 微信），再用系统粘贴进输入框；不再由插件擅自改系统显示状态。

## 1.11.4 (2026-12-14)

- 新增「剪贴板截图自动进对话」：用系统自带 Win+Shift+S、QQ/微信截图、PrintScreen 等任意方式截图，只要 DSH 刚在前台，图片会自动作为新的一张追加进输入框（不替换已有），因此连续截图天然成立；不抢占系统快捷键。
- 关闭该自动接收：开发者工具控制台执行 `localStorage.setItem('dsh-ig-clip-auto','0')` 后刷新；恢复设为 '1'。
- 说明：系统自带截图发生在别的程序里，本身没有本插件的标注工具；需要「截图后先标注再进输入框」见后续版本。

## 1.11.3 (2026-12-14)

- 同一张图同时出现在「工具卡」和「助手正文」时：**以正文为准**，正文里显示了就隐藏工具卡那张（整行都重复则整行收起）；正文没显示时工具卡那张保留、可点开可跳转。
- 灯箱翻页去重也以正文副本为代表，点工具卡那张会落到正文那张上。

## 1.11.2 (2026-12-14)

- 灯箱翻图按图片来源分成两套、互不串：从「我发的图」点进去只翻我上传的图，从「你回复的预览图」点进去只翻助手回复里的图；翻页/计数都在各自那一套内。
- 用户自己上传/发送的图片现在也能点开灯箱放大（此前主要对助手回复的预览图生效）。

## 1.11.1 (2026-12-14)

- 系统截图快捷键从 Ctrl+Alt+A 改为 Ctrl+Shift+C（原来的与系统归档冲突）；Alt+单击按钮仍可用。
- 整窗截图新增 Ctrl+Shift+D（更可靠）；双 Shift 改为 window 捕获并把判定窗口放宽到 800ms，仍保留。
- 快捷键绑定从 document 提到 window 捕获阶段，减少被输入框/宿主吞掉的可能。

## 1.11.0 (2026-12-14)

- 新增系统级截图：Alt+单击截图按钮 / Ctrl+Alt+A，调用 Windows 自带截图（ms-screenclip:），可框选任意应用与窗口，完成后自动进输入框。
- 宿主注册全局 Ctrl+Alt+A（DSH 不在前台也能触发，取决于宿主能否拿到 Electron globalShortcut）；拿不到时退回窗口内快捷键。
- 连续截图模式下，系统截图完成后自动再次打开，逐张追加。

## 1.10.5 (2026-12-14)

- 修「双 Shift 有时不管用」：改为时间窗判定（左右 Shift 在 600ms 内先后按下即触发），不再依赖 keyup 复位；窗口失焦 / 切到后台自动清零，避免上一次按住状态把下一次卡死。
- 说明：系统「粘滞键」弹窗会抢焦点，出现时那一下双 Shift 不响应，关掉粘滞键即可。

## 1.10.4 (2026-12-12)

- 截图快捷键：整窗截图改为「左右两个 Shift 一起按」（松开重生，替代原 Ctrl+Shift+Y）；框选仍为 Ctrl+Shift+X。
- 截图新增标注：选好区域后可在图上画箭头 / 矩形 / 画笔 / 序号，支持四种颜色、撤销、清空；完成时把标注烧录进 PNG，AI 能看懂标记位置。
- 说明：当前截图取景范围是 DSH 窗口区域（框选/整窗）；截其他 Windows 应用需走下一步的系统级全屏覆盖层（全局热键，规划中）。

## 1.10.3 (2026-12-12)

### 连续截图开关恢复到选区工具条（可随时开关）
- 1.10.1 把「连续」开关挪到了右下角，选完区后「取消/完成」工具条里看不到它，像"开关没了"。
- 本版把「连续截图」勾选框**同时放回选区工具条**（取消 / 完成 之间），右下角常驻开关仍在——两处都能开/关。
- 勾选实时生效（写 localStorage `dsh-ig-shot-continuous`）；勾上后每完成一张自动再截、逐张追加不替换。

## 1.10.2 (2026-12-12)

### 框选截图范围修正（两个任务栏 / 截不到最底部客户端）
- 根因：框选覆盖层画在 DSH 页面里（受限于 DSH 窗口内容区），却把「整屏冻结图」缩放塞进这个小区域 —— 于是覆盖层里看到的任务栏 + DSH 窗口下方真实任务栏 = 两个任务栏；且最底部客户端在页面之外选不到。
- 修正：框选截图改为**只抓取 DSH 窗口本身**（GetWindowRect），覆盖层与图像 1:1 对齐；不再出现第二个任务栏，客户端最底部也能完整框选。
- **快捷键去 Alt、避开常见截图键**：整窗截图由 `Ctrl+Alt+S` 改为 `Ctrl+Shift+Y`（不使用 Alt，兼容没有 Alt/Option 的苹果键盘；也不撞 Windows `Win+Shift+S`、QQ `Ctrl+Alt+A`、微信 `Alt+A`、飞书 `Ctrl+Shift+A` 等默认截图键）；框选仍为 `Ctrl+Shift+X`。
- 跨别的 Windows 窗口/整屏框选需独立的系统级全屏覆盖窗（QQ 那样），将在后续版本（与截图标注、暂存盘一起）提供。

## 1.10.1 (2026-12-12)

### 连续截图退出体验修复
- **不再需要"再截一张才能关连续"**：截图覆盖层右下角常驻一个「连续」勾选框 + 「结束连续」按钮，任何时候都能直接关，不必先选区。
- **Esc 一键结束**：连续截图进行中按 `Esc` 直接结束整个连续流程并自动把连续开关置为关（会取消 350ms 的自动重开）；非连续时 `Esc` 仍只是取消当前这张。
- 「完成」只在连续开启时才自动重开下一张；关掉连续后「完成」就只放一张。

## 1.10.0 (2026-12-12)

### 新功能：截图到输入框
- **截图按钮**：输入框（composer）旁新增相机图标按钮。**左键**=框选截图（整屏冻结 → 拖动选区域 → 完成）；**右键**=抓取整个 DSH 窗口直接放入输入框。
- **快捷键**：`Ctrl+Shift+X` 框选截图；`Ctrl+Alt+S` 抓整个 DSH 窗口。
- **连续截图**：框选工具条含「连续」开关，勾选后每完成一张自动再截，逐张追加到输入框、不替换。
- **任意界面**：框选基于整屏冻结画面，可框选屏幕上任意窗口/区域（不止 DSH）。
- **原生截屏**：渲染进程被 Electron 禁用了 getDisplayMedia，改由**宿主端** PowerShell + System.Drawing 原生截屏（整屏 / 前景窗口，DPI 感知），返回 PNG dataURL；客户端用 canvas 裁剪后走 composer **原生 paste 通道**注入（与 Ctrl+V 同路径，附件 / 缩略图 / 上传全部原生行为）。
- 适配 DSH 内核 0.2.2-rc.1。宿主 + 客户端都改：装完需**彻底退出 DSH 再启动**。
- 待续（下一版）：截图**标注**（箭头/矩形/序号/文字）、**暂存盘**跨对话搬运（坏对话兜底）。

## 1.9.7 (2026-12-11)

### 修复 / 增强
- **白底看不见按钮**：灯箱工具栏、缩放条、缩放百分比、左右导航原本是「15% 白底 + 白字」，在白色/浅色截图上不可见；改为深色半透明底（`rgba(0,0,0,.55)`）+ 细白边 + 投影，深浅主题与白/黑图片均清晰。
- **重复图去重**：同一张图在工具结果卡片与正文各出现一次时，灯箱导航不再翻两遍；按原图路径归一（去掉 `?w=` 缩放参数），保留最早位置、以正文末次节点作为「定位」落点。
- **新增「⌖ 定位到正文」按钮**：灯箱工具栏新增定位按钮，关闭灯箱、展开被折叠的图片块、把当前这张图滚到视野中央并亮一圈 1.2s；图片已随历史分页卸载时给出提示而不是无反应（长会话不主动加载全历史，避免卡死）。
- 适配版本：适配最新 DSH 内核 **0.2.2-rc.1**（`dsh` 引擎声明 `>=0.1.7-0 <0.3.0`）。改的是客户端 bundle，装完需**彻底退出 DSH 再启动**（Ctrl+Shift+R 不重读盘）。

## 1.9.6 (2026-11-25)

### 文档：新增效果演示视频
- 新增 `docs/images/lightbox-demo.mp4`（1280 宽、无声、约 1 分钟），展示从缩略图网格点开灯箱、滚轮放大、拖动平移、左右切图的完整操作。
- README / README-zh 的「效果预览」章节加入视频入口链接；`package.json` 的 `files` 白名单同步加入该视频，保证 npm 包内含此资源。纯文档与资源更新，功能代码零改动。
- 适配版本：适配最新 DSH 内核 **0.2.2-rc.1**（`dsh` 引擎声明 `>=0.1.7-0 <0.3.0`）。

## 1.9.5 (2026-11-16)

### 图标配色：写死品牌色，深色主题下不再看不清

- 根因：原 `icon.svg` 用 `stroke="currentColor"`，而 DSH 以 `<img>` / CSS `background-image`（data-URI）方式渲染插件图标，SVG 作为独立文档时 `currentColor` 取初始值黑色 —— 深色主题深底上几乎不可见。
- 改法：`currentColor` → 写死品牌色 `#7C5CF5`；几何、`viewBox`、线宽一律不变；浅色（#F2F3F5）与深色（#212227）两种底色实测均清晰。
## 1.9.4

### 新增
- 看图工具栏新增 **⟳ 检查更新**：查 npm 最新版，四态可见（检查中 `…` / 有新版本 `↑` 变红 / 已是最新 `✓` / 检查失败提示网络或代理），装完需彻底退出 DSH 再启动。
### 说明
- 此前本插件没有任何自查更新入口（`lib/*.js` 里更新相关关键词全 0 命中），不是版本没传上去。

## 1.9.3

### 症状

1.9.1 修完「四列 + 文字乱入」后，十张图终于横向成行了（3 列 float 流），但用户又报：
**「现在右图了但是第一个图片和其他图片不对齐」** —— 截图量化确认：第一行三张卡里，第 1 张卡顶边 y=26，第 2、3 张 y=46，**首图独自高出 20px**；第二行（y=200）三列完全齐平。是首图独有的一次性偏移，不是整行偏移，也不是行高差异。

### 根因

瓦片能成行，靠的是「十个零高 `<p>` + float 跨父级连成一条 float 流」（`markRowClears` 的注释早就记录了实测 DOM：`img → BUTTON.dsh-ig-tile.dsh-ig-tilewrap(float:left) → P(height 0) → DIV._markdown`）。

**但 `<p>` 仍然拥有一个行盒。** 只要那个段落里残留任何**行内幸存者**——零尺寸 span、空的灯箱槽、旧版本遗留的节点、宿主 `LoadedMarkdownImage` 返回 Fragment 时留下的兄弟节点——该段就不再是零高：

- 段落有了高度 → 它自己的行盒占位；
- 行盒把**它之后**的整条 float 流整体往下推；
- 于是「行盒之前的那张图」比后面所有图都高出一截。

插件从不给 wrapper 段落归零 margin/padding/line-height，也从不清理段落里的其它行内节点，所以这个偏移一旦出现就永久存在。

### 复现与选型（`D:\Temp\pw-test\replica-v11.html` + `measure-v11.js`，Playwright `channel:'msedge'`）

忠实照抄宿主 asar 里的 markdown CSS（`#md p{margin:16px 0}`、`.imageButton{display:inline-block;vertical-align:middle}`）+ 插件 1.9.1 CSS，`#md` 宽 826px、`--dsh-ig-cols:3`、10 图：

| 场景 | imgTop 实测 | 判定 |
|---|---|---|
| 基线（每段只含一个 float button） | 20,20,20 / 138,138,138 / … | 同排齐平 |
| 首段塞一个 `display:inline-block;width:0;height:0` 的 span | **20 / 57 / 57** …（`#1 pH=21`，`#2` 起 `pH=0`） | **复现首图偏移** |
| `#md > p:first-of-type{margin-top:0}` | 20/20/20（不变） | 段落 margin 不是成因 |
| 加 `.dsh-ig-tileline`（margin/padding/border/line-height/font-size/min-height 全归零） | 有幸存者时 4/4/4；无幸存者时仍 20/20/20 | **修复有效且不破坏基线** |

顺带确证：宿主自己就有 `._markdown_1ypvv_5>*:first-child,._markdown_1ypvv_5 p:first-child{margin-top:0!important}`，所以「首段 margin 归零」这条路本来就不通——真正的问题是行盒，不是外边距。

### 修复

`lib/client.js`：

1. 新增 CSS `.dsh-ig-tileline { margin/padding/border/line-height/font-size/min-height: 0 !important; }` —— 只归零**承载瓦片的那个段落**的盒模型与字体度量，让它彻底不拥有行盒。
2. `tickThumb()` 在「拿到 `dsh-ig-tilewrap`」的同一分支里调用 `markTileLine(host)`。
3. `untickThumb()` 调用 `unmarkTileLine(host)` 撤销，否则撤图后段落字号还是 0、散文会糊成一团。

**三重门禁（防历史回归，每一道都必要）**：

| 门禁 | 作用 |
|---|---|
| `tileLineOwner` = `host.parentElement`，且拒绝 `body`/`documentElement` | 行盒属于段落，不属于 float 自身 |
| `tileLineIsDirect` 要求 owner 里**恰好 1 个**瓦片子元素，且子树内也只有 1 个 | **绝不碰消息容器**——把它变成 BFC 会把 float 困住，整行塌成一列（这正是 `markRowClears` 注释里记录的历史事故） |
| `tileLineIsSafe` 有散文即拒绝（与 `tickThumb` 的 `hasText` 同一判据） | 不把带文字的段落字号归零 |

### 回归

新增 `test/probe-tileline.mjs`（23 项，源码断言 + 判定逻辑复刻双验）：CSS 六条归零、调用点顺序、撤销路径、三重门禁、四个 DOM 场景（单图段落通过 / 含散文拒绝 / 消息容器拒绝 / 零尺寸幸存者仍通过）。

`node test/run-all.mjs` → **12/12 全绿**（rowclear 18、gallery-mixed 17、tileline 23、delivery-banner 22、poprole 15、source-health 61、tool-result 39、dep-resolve 24、serve-integrity 33、viewable-body 32、heic-real 24、toolview-urls 20）。

### 生效条件

替换已安装包的 JS 必须**完全退出 DSH 进程再启动**（`Ctrl+R` 不重载 client bundle）。
## 1.9.2

### 症状

修完 1.9.1 后，模型调 `display_image` 一切正常（十张图全部正确返回 markdown），但**回复正文里一张图都没有**，用户回「正文里没图啊」。用户追问：「为啥非得说了才有，那算是插件的稳定性吗？」

### 根因（责任在模型侧，但插件能补最后一环）

| 层 | 事实 | 判定 |
|---|---|---|
| 插件功能 | `display_image` 每次正确返回 10 条 markdown，路由/转码/文件全部正常 | **没坏** |
| 铁律是否注册 | 启动日志实测 `image-gallery: image delivery law registered (order 1500, 826 chars)`（2026-10-23T11:21:17Z） | **注册成功** |
| 模型行为 | 调了工具、读了返回值、然后写了总结收尾，**没把 markdown 抄进正文** | **违规** |
| 结构性缺陷 | 铁律是常驻 system prompt section，离「刚拿到返回值」那一刻太远；模型看到一大段 markdown 就以为交付完成 | **真实缺口** |

一句话：**不是插件不稳定，是规则放的位置不对。** 工具结果被界面折叠成一行「已调用工具」，用户滚动正文时什么也看不到；而模型的注意力在工具返回那一刻最集中——规则应该出现在那里。

### 修复：工具返回值自带投递 banner

`lib/index.js` 的 `render()` 从「只返回 `value.markdown`」改为在**返回值最上方**加一条 banner：

```
⚠️ 图片还没送达。以下 markdown 必须原样复述进你这条回复的正文，否则用户看不到任何图。
（本批 10 张：正文里应出现 10 处 ![ ；工具行折叠，不算送达）

<原始 markdown 原样保留>

（<原有 note>）

⚠️ 收尾自检：本条回复正文里 ![ 的出现次数必须 = 你声称发出的张数。
```

要点：
- banner 在 markdown **之前**，是模型读到的第一行；
- 带**张数**，把「复述了几张」变成可数目标；
- 末尾**收尾自检**，回复前必须数 `![` 出现次数；
- `count` 缺失时（搜索/异常路径）自动省略张数行，不崩；
- 原 markdown 与 note **一字不改**，纯追加，不破坏渲染。

### 回归

新增 `test/probe-delivery-banner.mjs`（22 项）：banner 位置/顺序/张数提示/自检提示、原 markdown 完整保留、`count` 缺失与空 markdown 不崩、旧「只返回 markdown」行为不再回归。

`node test/run-all.mjs` → **11/11 全绿**。

### 生效条件

宿主侧 `lib/index.js` 改动同样需要**完全退出 DSH 进程再启动**。

---

## 1.9.1

### 症状

用户实测报告：**一次连发十张图之后，图片自己排成了四列，而且表格/文字挤进了图片行之间**；手动点一下缩略图开关反而恢复正常。截图实锤：4 张图排成一行，右侧「#/文件/内容」表格被压在图片行中间的空隙里。

### 根因（两条叠加）

| # | 位置 | 问题 |
|---|---|---|
| ① | `isGalleryContainer()`（`lib/client.js`） | 判定「这条消息该不该套九宫格」时，遇到散文段落、表格、标题等**非图片子节点只是 `continue` 掉、不拒绝**。于是一条「10 张图 + 9 段散文」的消息容器，只要图片数 ≥ 2 就被判成九宫格，**整条消息行被套上 `display:grid`**。 |
| ② | `.dsh-ig-gallery` CSS | `grid-template-columns: repeat(auto-fill, minmax(180px, 1fr))`。容器宽 826px 时 `floor((826+8)/188) = 4`，**正好四列**——这就是「自动变四列」的算术来源。 |
| ③ | `applyGalleries()` 调用点 | 被 `if (touched) applyGalleries();` 门控（只有本轮扫到新图才复算）。流式输出时图片先到、表格后到：九宫格类在「只有图」那一刻就落上了，**后到的表格永远拿不到横跨整行的 `dsh-ig-span`**，只能作为普通 grid item 被塞进 180px 轨道——这就是「文字乱入」。 |

**为什么手动点缩略图就正常**：缩略图开关走的是 `toggleAllBlocks("thumb")` → `tickThumb` + `markGridHosts` + `markRowClears` 的 **float 方案**，与 `dsh-ig-gallery` 的 grid 方案是两套完全独立的实现，且 `applyBlockMode()` 会主动摘掉相关 class。所以一键就回到正常布局。

**为什么 1.7.2 说修过却又出现**：1.7.2 修的是 `.dsh-ig-thumbs` 那条路（整行套网格把散文/表格排进轨道），`dsh-ig-gallery` 这条遗留老路一直没动——同一个病，两扇门。

### 修复（两处，共 +20/-1 行）

1. **`isGalleryContainer()` 遇到任何非图片子节点直接 `return false`**：混合图文的消息容器永远不再进网格。纯图片容器（≥2 图，可含 `<br>`）行为不变。
2. **`applyGalleries()` 移出 `touched` 门禁**：每次 `enhance()` 都无条件复算，流式后到的散文/表格也能被正确标记（或把不该有的 gallery 类摘掉）。

### 回归

新增 `test/probe-gallery-mixed.mjs`（17 项，源码断言 + DOM 桩逻辑复刻双验）：
- 10 图 + 9 文 → 不判九宫格；4 图 + 表格 → 不判九宫格；文在图前 → 不判；
- 纯 4 图 / 图+BR+图 → 仍判九宫格（能力没被修没）；
- 单图、单图+文、空容器、body → 均不判；
- `applyGalleries` 不再被 `touched` 门控。

`node test/run-all.mjs` → **10/10 全绿**。

### 生效条件

client 端 JS 必须**完全退出 DSH 进程再启动**（`Ctrl+R` 不重载 client bundle）。

---

## 1.9.0

### 症状

插件自身的功能全部正常（灯箱、缩略图网格、隐藏、TIFF/HEIC 转码逐条实测通过），但**换一台机器、换一个人安装后，仍然可能出现「一张图都没看见」**。也就是说：这不是某个功能坏了，而是「图能不能出现在用户眼前」这条链路在宿主侧有三道硬约束，插件无法绕过。

### 宿主侧三层硬约束（本次源码级核实）

| 层 | 源码坐标 | 结论 |
|---|---|---|
| 工具行默认折叠 | 宿主 `lib/types/client/tool/` 的 `ToolRow` + `useDisclosure()`（`expandedVersion` 初值 `null`） | 任何工具的正文内容默认收起，用户只看到一行摘要 |
| 图片卡片白名单 | 宿主 `lib/types/client/tool/models/image-card-model.js`：`if (call?.name !== "read_image") return null;`，`IMAGE_ENVELOPE` 正则 + `IMAGE_MEDIA_TYPES = {png,jpeg,webp,gif}` | 只有 `read_image` 的结果会被提升成图片卡片；`display_image` 永远拿不到这条通道 |
| 原生工具无法返回图片块 | 宿主 `assertRenderedContent`：`output.render` 只接受 content block 数组（实际只能 `{type:"text"}`）；只有 MCP 桥接的 `prepareImageProjection` + `attachments.saveImages` 能产出 `{type:"image", attachment}` | 插件侧无法把图塞进工具结果让界面直接出图 |

结论一句话：**「必须把 markdown 复述进正文」不是插件的偷懒约定，而是宿主架构决定的唯一可行路径。**

### 官方图片槽位只服务 read_image

`tool.call.images` 是宿主声明的图片槽位（`packages/client/ui-tool/src/client/contract/slots.ts:44`，`kind:"single"`、`scope:"session"`），官方填充者是 `client-ui-attachment` 的 `MessageImages`（priority 100）。官方 `read-image-toolview` 的注册范式是：

```js
ctx.slots.register({ name: "tool.call.toolview", key: "read_image", locale: CONVERSATION_NS,
  children: { "tool.call.images": { kind: "single", scope: "session" } } }, ReadImageRow);
```

宿主 README 原文：「内嵌图像预览依赖 UI 组合：工具结果卡片经由浏览器的 `tool.call.images` 槽位渲染图像，由附件呈现插件填充；未组合该插件的 UI 改为显示结果的信封文本。」

本插件的 `DisplayImageRow` 走 `tool.call.toolview` + `key:"display_image"`，未声明 `children["tool.call.images"]`，因此即使渲染正确也只在折叠区内可见 —— 与上面的架构结论一致。

### 修复：工具行的图片抽取自 1.8.0 起一直是死的（`igImageUrls`）

`lib/client.js` 里 `DisplayImageRow` 靠 `igImageUrls` 从工具结果的 text 块里抽图片地址。这个函数的正则只认**内联式** `![alt](目标)` 且目标必须以 `http(s)://` 或 `/` 开头：

```js
var re = /!\[[^\]]*\]\(((?:https?:\/\/|\/)[^)\s]+)\)/g;
```

但 `lib/index.js` 的 `bodyMarkdown()` 从 **1.8.0** 起产出的是**引用式**（为了流式期间不把半截路径刷进对话）：

```
![图1][ab3]

[ab3]: C:/Users/<user>/.dsh/image-gallery-auto/a.jpg
```

`git show` 比对确认：1.7.x 与 1.8.0 的 `igImageUrls` **字节完全相同** —— 改正文格式时漏同步客户端。后果：

- 引用式没有括号 → 正则不匹配；即便内联，`C:/…` 也不以 `/` 或 `http` 开头 → 同样不匹配。
- 所以 `igImageUrls` 永远返回 `[]`，`DisplayImageRow` 永远走 `urls.length === 0` 的纯文本分支。
- **工具行展开后只显示 markdown 原文，一张图都不出。**（正文通道不受影响：正文由宿主自己把引用式成对改写成 `api/file?path=…`，不经过这个函数。）

修法：

1. `igImageUrls` 现在同时支持**内联式 / 全文引用式 / 折叠式 `![alt][]` / 简写式 `![alt]`**，通过同文本内的 `[label]: dest` 定义行解析，标签大小写不敏感、首个定义优先（与宿主 `renderImageReference` 的规则一致）。
2. 新增 `igLocalToRoute()`：本地 Windows 绝对路径改写成 `/images/?abs=<编码>`。**必须改写**——renderer 跑在 `dsh-app://app`，裸 `C:/…` 会被按该 origin 解析，永远加载不出来。`http(s)` / 已根相对 / `data:` / `blob:` 原样透传。
3. `DisplayImageRow` 改为先把所有 text 块 join 再抽取：引用和它的定义行可能落在不同的 text 块里，分开抽会解析不到。
4. 结果去重，顺序保持文档顺序。

新增回归探针 `test/probe-toolview-urls.mjs`（20 项断言），已并入 `test/run-all.mjs`：

```
✓ probe-toolview-urls.mjs    PASS  20/20   工具行图片抽取（引用式/内联式/折叠式/简写式）
结果：通过 9 / 失败 0 ✅ 全绿
```

鉴别力已做负控验证：把探针指向修复前的 `client.js`，引用式与「内联式 + Windows 路径」两项立刻变红（2/4 红），说明它真的能抓住这个缺陷，不是摆设。

> 为什么原有 8 个探针 292 项断言全绿也没发现它：它们验的是**宿主侧交付链路**（图源健康/转码/两道闸门/正文副本），没有一个覆盖**客户端抽取函数**。这次把客户端那一半也纳入了回归。

### 安装侧排查（给别人装时按顺序查）

1. **宿主启动日志三条齐全**：`image-gallery: serving from ... (sharp: available)` / `image-gallery: image delivery law registered (order 1500, 826 chars)` / `image-gallery: display_image tool registered`。缺第三条 = `tools` 服务或 `defineTool` 不可用（插件会 `warn: display_image tool skipped`）；缺第二条 = `systemPrompt` 服务不可用（`warn: systemPrompt service unavailable, delivery law skipped`）—— 此时铁律没进 system prompt，模型很可能只在工具行里出图，用户就看不到。
2. **`sharp: unavailable` 不是「看不到图」的原因**，只影响 TIFF/HEIC（会变成「图片无法预览」）。根因是 junction 安装后 `createRequire(import.meta.url)` 从 `local-plugins/` 向上找不到 `profiles/<name>/node_modules`；插件已用多根解析（模块自身、execPath、EXEPATH、cwd、各祖先 + 遍历 `.dsh/profiles/*`）兜底。
3. **profile 的 `package.json` 里 `dsh.profile.bundles` 必须含 `dsh-chat-image-lightbox`**，且 `<profile>/node_modules/dsh-chat-image-lightbox` 必须存在（Junction 或实体目录）。只有前者没有后者 = 宿主静默跳过，日志零行。
4. **客户端 bundle**：`lib/client.js` 必须存在且 `package.json` 的 `exports["./client"]` 指向它；缺失会导致客户端激活失败。改了 `lib/client.js` 之后必须**完全退出进程**再启动（`closeToTray: true` 时点 × 只是收进托盘，进程不退出 = 没重启），`Ctrl+R` 不重载客户端 bundle。
5. **`dsh.client.inject` 里写错包名是静默无效**（宿主 `arriveGraphRow` 对 `inject` 里查不到的包只是跳过、不报错）；`external` 才会硬失败。所以 inject 写错不会导致「不显示」，别往这个方向排查。
6. **`browserAccess: false`（默认）时用普通浏览器/curl 直接访问 `/images/?abs=…` 会拿到 403 `Browser access is disabled`** —— 这是**预期行为**，不影响 Electron 桌面端在界面里看图。

### 版本

三处版本区间统一收紧为 `>=0.1.7-0 <0.3.0`：

| 字段 | 原值 | 新值 |
|---|---|---|
| `engines.dsh` | `>=0.1.7-rc.1` | `>=0.1.7-0 <0.3.0` |
| `peerDependencies["@deepseek-ai/dsh"]` | `>=0.1.7-rc.1` | `>=0.1.7-0 <0.3.0` |
| `devDependencies["@deepseek-ai/dsh"]` | `>=0.1.7-rc.1` | `>=0.1.7-0 <0.3.0` |

`@deepseek-ai/cordis` 保持 `^4.0.2` 不动（本机 vendored 为 4.0.5，落在区间内）。

**下界改成 `-0` 的理由**：`0.1.7-0` 是「零预发布号」写法，比 `0.1.7-rc.1` 覆盖更广——`-rc.1` 会漏掉 `0.1.7-alpha.*` / `0.1.7-beta.*`，而 `-0` 把整个 `0.1.7-*` 预发布谱系都纳入。`0.1.7-rc.1` 恰好是 peer 变运行时门禁的断层版本，写在门禁生效前后都安全。

**上界 `<0.3.0` 的理由**：DSH 插件家族规范要求按世代切上界、禁止开区间（`dsh-plugin-guide` 的 `data/peer-range.json` canonicalRange 就是 `>=0.2.1-0 <0.3.0` 这类写法）。本插件只用 Cordis 基础 + `webServer`/`tools`/`systemPrompt` 三个宿主服务 + 客户端 `slots`，全部在 0.1.x 世代内就有，故 `>=0.1.7-0 <0.3.0` 是准确区间。

**上界的真正价值（为什么这条对「别人安装」最要紧）**：`peerDependencies` 是**运行时门禁**——`app-boot/src/plugin-compatibility.ts` 在插件被 `import` **之前**校验，不匹配的行被直接置为 `disabled`，模块永不导入（门禁语义 `includePrerelease: true`）。不写上界时，将来 0.3.x 出现破坏性变更会让插件「装上、看似正常、但静默失效」，这正是「别人装了看不到图」最隐蔽的形态；写上界后宿主会明确报版本不兼容并禁用，用户立刻知道原因，而不是对着一个不工作的插件猜。

本机实测基线：`@deepseek-ai/dsh` = `0.2.1-rc.2` ✅ 落在区间内；`@deepseek-ai/cordis` = `4.0.5` ✅；桌面壳 FileVersion `2.0.19-next`。

### 元数据清理：移除不存在的 `dsh.client.inject` 条目

`dsh.client.inject` 原为三个包名，其中 `@deepseek-ai/dsh-client-runtime` **在宿主 bundle 里不存在真实 manifest**（`"name": "@deepseek-ai/dsh-client-runtime"` 命中 0 次；另两个 `dsh-client-ui-conversation` / `dsh-client-ui-tool` 各命中 2 次）。已移除该条，现为：

```json
"dsh": { "client": { "inject": ["@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-tool"], "platform": "web" } }
```

**这不是故障修复，只是消除噪声**：宿主对 `inject` 里查不到的包只是不排队、不报错（`arriveGraphRow` 的实现），所以写错包名不会导致插件不加载。但留在那里会误导后来排查的人往这个方向查，故清掉。真正会硬失败的是 `external`。

---
## 1.8.9

### 症状

全格式发图验收（10 种格式 × 2 张随机图）**功能全部正常，但第一轮 20 张用户一张都没看见**，回了两次：「啥意思你把图发哪里了」「一张没看见啊」，并附截图——截图里我的回复正文只有一张格式对照表，工具调用被界面折成一行「⊗ 已调用工具，更新了计划，已写入文件」。

### 根因

1.8.8 的铁律第 1 条写的是「**不得只依赖工具调用行**」，语义正确但**可被绕开**：模型可以把 20 张全留在工具行里，正文只写一张讲格式的表，形式上"没有只依赖工具行"（写了正文），实际上用户看到的图是 0 张。铁律缺三条硬约束：

| 缺什么 | 后果 |
|---|---|
| 没有「**必须把返回的 markdown 原样复述进正文**」 | 工具结果留在折叠区即可蒙混过关 |
| 没有「**表格/结论/清单不算图**」 | 用一张描述表格冒充交付 |
| 没有「**收尾计数自检**」 | 回复发出去前没有任何自检，错了只能等用户退回来 |

### 修法

`IMAGE_LAW_TEXT` 重写为 6 条硬约束 + 1 条收尾自检（682 → 826 字符）：

1. **必须复述**：display_image 返回后把 markdown 原样抄进当前回复正文，只留工具结果 = 违规。
2. **表格、结论、清单都不算图**：正文里没有 `![` 就是没发图。
3. 每张图各自成段，禁止「见上文」「已发送 N 张」。
4. 路径不是图、链接文字不是图。
5. 引用式两行（`![图1][1]` + `[1]: C:/…`）必须成对出现。
6. 编号由插件决定，多批用 `start=<上一批末尾+1>`。
7. **收尾自检**：数正文里 `![` 的出现次数，必须等于声称的张数；不相等就补贴或如实说明。

### 全格式发图验收（1.8.9 实测，用户逐条确认「可以都出来了」）

| 格式 | 路线 | 结果 |
|---|---|---|
| JPG / PNG / WEBP / GIF / BMP | 原文件直读 | 20/20 出图 |
| AVIF | 原 `.avif` 直读（**不转码**，推翻 1.8.5 时"大概率需要转"的预期） | 出图 |
| SVG | 原 `.svg` 直读 | 出图 |
| ICO | 原 `.ico` 直读（256/192 内嵌 PNG） | 出图 |
| TIFF / HEIC | 插件转 PNG 副本进正文 | 出图 |

素材：`<local-temp>\lightbox-lab\formats-rand\`（随机图源池 315 张打乱后取用，扩展名与真实 magic 20/20 一致）；生成脚本 `build-formats-rand.mjs`；转码副本落 `C:\Users\<user>\.dsh\image-gallery-auto\`。BMP 1.8 MB / 2.3 MB 也正常，AVIF 与 ICO 无需兜底。

### 文档

- README 六张效果图全部换成真实截图（灯箱、切换图片、3/4/5 列网格、隐藏），旧图 `columns-multi.png`、`chat-image-lightbox.png` 移除；灯箱工具栏按截图逐项写全（关闭/下载/上一张/下一张/复制/在文件夹中显示/缩略图网格/隐藏/缩放/旋转/复位/当前比例/计数）。
- 新增 `docs/EXPERIENCE.md`：跨 5 段会话（be72f192 → 769d4e8f → d95237a9 → 407184b5 → 本次）的经验总账，含宿主硬约束、探针鉴别力纪律、搜图链路坑、反模式清单。

---

## 1.8.8

### 症状

搜「喜羊羊」→ `limit: 3` → **一张都没有**，直接报错 `搜图失败：图源返回的 3 张图片一张都下载不下来`。同一时刻用同样的关键词、同样的网络，搜「刘亦菲」`limit: 12` 却是 12 张全好。也就是说坏的不是图源、不是网络，是**候选池的取法**。

### 根因

Bing 的排序把几个防盗链站点排在最前面。实测「喜羊羊」前几条：

| 主机 | 花瓣 Referer | 自身域名 Referer |
|---|---|---|
| `bkimg.cdn.bcebos.com`（百度百科） | `HTTP 403` | `HTTP 403` |
| `i0.hdslb.com` / `i1.hdslb.com`（B 站） | `HTTP 403` | **200 / 1.5 MB** |
| `gd-hbimg.huaban.com`（花瓣） | 200 | `567`（腾讯 EdgeOne 拦截） |

而 1.8.7 的两个决定把这三条 403 放大成了「整查询失败」：

1. `searchImages` 只返回 `want` 张（`slice(0, want)`）。要 3 张就只拿 3 张，前 3 条恰好全是被拒主机 → 池子空了。
2. 交付前的下载是「整池一次性下载，一张不成就算全灭」。

### 修法

| 改动 | 说明 |
|---|---|
| **候选池放大到 `want × 4`**（上限 40） | 前几条不可用时后面还有货。搜索页本来就有 35 条结果，只取 3 条毫无必要。 |
| **分批下载，每批 8 张，凑够 `want` 就停** | 不下整池（搜 3 张不该下 40 张），也不只下前 3 张（那正是坏的地方）。四路并发始终打满。 |
| **403/401/567 换同源 Referer 再试一次** | 实测 36 个真实候选：花瓣 Referer 32/36、同源 Referer 32/36、**两者都试 33/36**。`i1.hdslb.com` 只有同源能救；`gd-hbimg.huaban.com` 反过来，同源会坏成 567 —— 所以两个都试，谁成算谁。 |
| **`note` 不再互相覆盖** | 旧代码「已交付 N 张」和「N 张下载失败」是同一个 `savedNote` 赋值，后写的把前面的吃掉。现在合并成一句。 |
| 多出来但没发的图如实说明 | `另有 N 张可用但未发（只取前 12 张）`，方便判断「是不是图源只有这些」。 |

### 实测对照

| 查询 | 1.8.7 | 1.8.8 |
|---|---|---|
| 喜羊羊 `limit: 3` | **0 张，报错** | **3 张，8.0 秒** |
| 刘亦菲 `limit: 12` | 12 张，17.5 秒 | 12 张，7.9 秒（另有 4 张可用未发） |

失败也照样说出来：`5 张下载失败（链接已失效或被站点拦截），已跳过不发。原因示例：https://bkimg.cdn.bcebos.com/p：HTTP 403`。

### 探针（1.8.8）

`probe-source-health.mjs` 54 → **61 项**。新增的不只是静态 grep：还加了三条**真行为**断言——
用假的 `getBytes` 喂一个 403，断言**第 2 次请求的 Referer 真的变成了同源**（只 grep 到
`got.status === 403` 这个分支，证明不了它真换了头）；再用 404 做对照组，断言**不该换**
（否则每次 404 都要白等一轮重试）。全套 19 套件全绿。

### 教训

**「取够了」和「取到了」是两件事。** 旧代码把「图源给了 3 条结果」当成「这 3 条就是我能交付的 3 张」，中间的下载失败没有任何补救余地。候选池的作用不是多抓，而是**给失败留出替补**——尤其是排在前面的恰好是最容易被拒的那几个站。

**一个 Referer 不可能对所有主机都对。** 防盗链的判据是「请求像不像从我自己站点发起的」，所以对 A 站正确的东西对 B 站必然错。唯一稳的做法是失败后换一个再试，而不是找出「正确的那个」。

## 1.8.7 — 搜图只抽样 4 张就放行，「图8/图9」根本没人验过

### 症状（用户截图 + 原话）

一次回复发了 9 张图，正文第 8、9 张显示「图片无法预览 · 图8」「图片无法预览 · 图9」。
用户还问了一句：「这次为啥从序号3开始此外又没显示出的图」。

### 两个症状，两个互相独立的根因

**根因 A：健康门禁只抽样 4 张，其余 31 张从没验过。**

搜图的候选可能有 35 张，`sampleSourceHealth` 只抽 4 张判断「这个图源整体靠不靠谱」。
抽样通过之后，交付循环只对**抽样说坏了的**那几张做补救（`rescueIdx = blocked || unverified`），
其余图**原样把远程 URL 写进正文**。于是抽样之外的死链直接上屏：

| 那张图 | 实测 |
|---|---|
| `n.sinaimg.cn/sinacn10/774/w950h1424/20180512/3fd8-hamfah8662149.jpg` | **404 `application/xml` 257B**，body = `<Error><Code>NoSuchKey</Code>…` |
| `www.renwuji.com/wp-content/uploads/…~noop_gsyxlkaiwak.jpg` | **307** 跳到 `static.xsite.com.cn`（换了个 host），浏览器跨源被拦 |

注意第二张：`getBytes` 会跟随重定向，所以**探针看到的是 200 真图**，探针没撒谎；
但正文里的 `<img>` 是浏览器自己去请求原始 URL，307 到另一个域名时被拦。
也就是说「探针说能加载」和「正文能不能显示」根本不是同一件事。

**根因 B：编号每次调用都从「图1」重新数。**

`bodyMarkdown` 的 alt 是 `![图N][salt+i]`，N 是**本次调用内**的序号。
一个回复里调 3 次 `display_image`（目录 4 张、keep 2 张、搜图 3 张），
插件就产出三组「图1…」，正文里出现两组「图1~图4」+「图1~图3」，
用户一眼看过去就是「从序号3开始」——他的观察是对的，编号确实乱。

### 修法

1. **搜图交付前逐张下载并校验字节**（不再只救被抽样判坏的）。
   `mapLimit(picked, 4, …)` + `httpGetBuffer`（内部 `looksLikeImage` 拒绝非图片），
   每张都落成本地文件，正文 Markdown 指向本地文件 —— CDN 过期、307 换域、防盗链、
   死链统统与正文无关。下载失败的**不发**，并在 `note` 里如实报张数与第一手原因。
   一张都下不下来就抛错，不返回空结果。
   代价：一张一个请求、4 路并发，3~5 张通常几百毫秒。
2. **新增 `start` 参数**（`display_image` 入参），`bodyMarkdown(items, start)` 从它起编号。
   同一次回复发多批时，第二批传「上一批最后一个编号 + 1」，正文编号 1 连到 N。
   投递铁律新增第 5 条：编号由插件决定，正文不许自己写数字。
3. `note` 增加「；交付前已逐张下载并校验字节」，把「已交付 N 张（每张都验过 magic 字节）」
   与「N 张下载失败（链接已失效或被站点拦截），已跳过不发。原因示例：…」分开说清楚。

### 实测（真跑，不是脚本数字）

脚本 `E:/tmp/lightbox-lab/verify-187-search.mjs`（真 import 插件 + 真 `apply()` + 真 `execute`）：

- 「毛晓彤」4771ms → 交付 3 张，note：
  「图源：Bing 图片（抽样 4 张，2 张可加载）；交付前已逐张下载并校验字节；2 张下载失败（链接已失效或被站点拦截），已跳过不发。原因示例：https://c-ssl.duitang.com/uplo：不是图片（content-type=text/html;charset=utf-8，开头=<!doctype html> <html> <head> ）」
  3 张全 `localised=true`、magic `ffd8ffe0`、1,367,436 / 287,742 / 557,737 B。
- 「蔡秀彬」4817ms → 交付 5 张，note「…4 张可加载）；交付前已逐张下载并校验字节；已交付 5 张（每张都验过 magic 字节）」。

脚本 `E:/tmp/lightbox-lab/verify-187-numbering.mjs`（一个回复里连发三批）：

```
第一批 目录4张（不传 start） → 图1 图2 图3 图4
第二批 keep2张（start=5）    → 图5 图6
第三批 搜图3张（start=7）    → 图7 图8 图9
编号是否 1 连到 9： ✅ 连续
```

9 张交付文件全部存在、magic 全是真图（JPEG `ffd8ffe0` / WEBP `52494646`）、
大小 32,711 ~ 1,367,436 B。

### 探针

`probe-source-health.mjs` 45 → **54 项**：删掉 7 条已失效的旧断言（「已抽样的图不再重复探测」
「无法确认可加载的图不发给用户」等），新增逐张下载 / 失败记 `rescueError` / 只留拿到本地副本的 /
如实报张数 / 一张都下不下来就抛错 / 续号行为（`start=5` 出图5图6、`start=3` 单张出图3、
不传 start 仍是图1图2、单张不传仍是裸「图」）。这些行为断言跑的是**被测源码本身**（括号配平抠出来的函数），
不是复制品。

回归：`node test/run-all.mjs --full` → **19 套件全绿 / 0 失败**。

### 三条教训

1. **抽样不是验证。** 「4/35 可加载」只能说明这个图源的**整体质量**，不能说明**这一张能不能显示**。
   凡是「用户会直接看到的东西」，判据必须是那一件东西本身拿到了证据，不能是同批次的统计推断。
2. **探针跟随重定向，浏览器不跟。** 探针看到 200 真图、正文却失败，是因为两条链路的重定向策略不同
   （`getBytes` 手动跟 5 跳，`<img>` 跟到别的域名就被跨源规则拦）。测「能不能显示」就得让**能显示的那一端**去取，
   或者干脆把字节抓到本地、让两端看同一个文件。
3. **编号是交付语义的一部分。** 用户「数不出张数」和「看不到图」一样是交付失败。
   插件每次调用自己从 1 数，是对的局部行为、错的全局语义；补一个 `start` 就把全局语义交回调用方。

## 1.8.6 — HEIC 从来就没成功过：sharp 没有 HEVC 解码器

### 症状

一个**真正的** HEIC 文件放进对话，正文显示「图片无法预览」。而此前三个版本（1.8.3 / 1.8.4 / 1.8.5）的 CHANGELOG 和探针都写着「HEIC 已验证通过」。

### 为什么之前的"验证"是假的

本机唯一那个 `.heic` 文件——`updates/maoxiaotong/6239785344_1080x1619_毛晓彤__@weibo.com.heic`——**根本不是 HEIC**：

```
$ head -c 12 该文件 | od -An -tx1
 ff d8 ff e0 00 10 4a 46 49 46 00 01
      ↑↑↑ JPEG SOI + APP0 "JFIF"
```

后缀写的是 `.heic`，字节是普通 JPEG。插件按后缀走 HEIC 分支，sharp 高高兴兴解了个 JPEG，探针断言"转码成功"→ 全绿。**真正的 HEIC 解码路径一次都没被走过。**

全盘扫描确认：`.dsh` 与 `E:\tmp` 下带 `.heic/.heif` 后缀的文件只有 2 个（互为副本），内容是同一个 JPEG；按 magic 扫（ftyp brand = heic/heix/hevc/mif1）**0 命中**。

### 真正的根因

sharp 0.35.5 / libvips 8.18.7 自带的 libheif 是**没有编入 HEVC 解码器**的构建。它读容器完全正常，一请求像素就报错：

```
$ node -e 'sharp("real.heic").metadata()'
OK   format=heif 1440x960 compression=hevc      ← 容器读得动

$ node -e 'sharp("real.heic").webp().toBuffer()'
FAIL heif: Error while loading plugin: Support for this compression format
     has not been built in: HEVC (a suitable decoder plugin is libde265)
```

**元数据读通 ≠ 能解码。** 这正是当初误判的机制：`metadata()` 成功被当成了能力证明。`sharp.format.heif` 显示 `input.file=true` 也是骗人的——那是容器层的能力，不是编解码器的。

### 修法：接 Windows WIC 兜底解码

Windows 自带 HEIF/HEVC 解码能力（本机已装 `Microsoft.HEIFImageExtension 1.2.48.0` + `Microsoft.HEVCVideoExtension 2.5.33.0`），WIC 解这个真 HEIC 毫无问题：

```
WIC: 1440x960 → PNG 520x347, 403695 B, 532 ms
```

- `wicAvailable()` — 仅 Windows 为真，非 Windows 直接跳过兜底。
- `wicToPng(src, dst, width, timeoutMs)` — 一次性 PowerShell + WIC 转 PNG。脚本用 `-EncodedCommand`（UTF-16LE base64）传递，**路径和引号永远不会经过命令行解析**，避免中文路径/空格/引号地狱。支持按宽度等比缩放、60s 超时、进程可 kill。
- `ensureViewable()` 的 `catch` 分支：sharp 抛错后若 WIC 可用则走兜底，产出仍超 16MB 就按 0.7 递减宽度重试（下限 1024），失败才如实报错「sharp 报 X；系统 WIC 兜底也失败：Y」。
- 工具行 handler（`imageFileHandler`）的转码 `catch (e2)` 同样接 WIC，写临时 PNG 后读回、删临时文件。

### 新增探针：probe-heic-real.mjs（24 项）

它存在的唯一理由就是**防止再拿错标文件冒充 HEIC**，所以分三层：

1. **素材真实性**（6 项）：fixture 必须 `offset4 == "ftyp"`、brand ∈ {heic,heix,hevc,hevx,mif1,msf1}、**首字节不能是 FFD8FF**（错标 JPEG 立刻被抓）、box 结构（ftyp/meta/mdat）必须完整覆盖整个文件（防截断下载）、必须含 ftyp 与 mdat。
2. **源码接线**（6 项）：`wicAvailable` / `wicToPng` / `-EncodedCommand` / 两处 catch 都接了 WIC。
3. **真跑转码**（12 项）：真导入插件、真 `apply()`、真 `execute()`，要求产出 `.png` 副本、magic 必须是 `89504e470d0a1a0a`、>10KB、≤16MB、原 `.heic` 未被改写、正文 markdown 指向副本而不是 `.heic`、且**不抛错**。

固定素材：`test/fixtures/real-hevc.heic`（293608 B，brand `mif1`，box = ftyp 24 + meta 510 + mdat 293074，正好覆盖全文件）。

### 鉴别力验证（这一步不能省）

造一个把 WIC 兜底整段删掉的坏副本：

| 代码 | probe-heic-real 结果 |
|---|---|
| 真代码 | **24/24 全绿** |
| 删掉 WIC 兜底（-1290 字节） | **11 通过 / 4 失败** ❌ |

失败项正是：`ensureViewable 的 catch 里调用了 WIC 兜底`、`工具行 handler 的 catch 里也接了 WIC`、`真 HEIC 能转码而不抛错`（报 `bad seek` + `HEVC ... not been built in`）、`真 HEIC 没有被拒绝`。探针不是恒真。

第一版探针在坏代码上是**抛异常崩掉**而不是报红，已改成捕获异常并作为失败项上报——一个会崩的探针迟早被人忽略。

### 回归

`node test/run-all.mjs --full` → **19 套件全绿 / 0 失败**（本地 8 + 实验室 11）。

### 教训

1. **"能读元数据"不是"能解码"。** 判定一个解码能力，必须让它真的吐出目标格式的字节，并且验 magic。任何只看 `metadata()` / `format.xxx.input=true` 的断言都可能在骗你。
2. **样本的扩展名不是样本的身份。** 那个 `.heic` 骗了三个版本。凡是用真实文件做测试素材的探针，都必须先验素材本身的 magic，把"素材真实性"作为第一条断言。测试素材本身要有断言，否则测试的是幻觉。
3. **没有鉴别力验证的探针等于没有探针。** 只有把代码改坏、看它变红，才知道它到底在测什么。

### 已知边界

- WIC 兜底仅 Windows。Linux/macOS 上真正的 HEVC-HEIC 仍会失败（sharp 同一构建缺解码器），报错会如实说明。
- AVIF（`ftyp avif`，AV1 编码）sharp 原生支持，不需要 WIC；实测压缩参数 `hevc` 不被本机 libheif 支持，`av1` 可以。

## 1.8.5 — 2026-10-21

### 🔴 修：正文里的 TIFF / HEIC 永远显示不出来 —— 正文那条路根本不经过插件的转码

1.8.4 修好了 sharp 的加载，工具行里的 `<img>` 已经能正常显示 TIFF 了，
但**对话正文里**的图仍然是「图片无法预览」。这不是没修干净，是修错了地方：
两条路走的根本不是同一个 handler。

**两条路的区别（在 `app.asar` 里逐字读到）**

| | 工具行里的图 | 正文里的图 |
|---|---|---|
| 谁在服务 | 插件的 `/images/?abs=…` | 宿主 `api/file?path=…` |
| 会不会转码 | 会（`imageFileHandler` 里 TIFF→PNG） | **不会** |
| MIME 怎么定 | 插件按转码结果给 | `mime.lookup(扩展名)` |
| 字节怎么出 | 转码后的 PNG | `fs.readBytes` 原样流出 |

正文里 `![](C:/…/x.tiff)` 的流转是：
`parseFileLink` → `fileImages.resolve` → `localPathMediaUrl` → `fileMediaUrl`
→ **`api/file?path=…`** → `serveFile()`。而 `serveFile()` 的全部工作是

```js
const mediaType = mime.lookup(target.displayPath) || "application/octet-stream";
headers = { ...BASE_HEADERS, "Content-Type": mediaType };
const bytes = await fs.readBytes(target, request.signal, maxBytes);
return new Response(bytes.slice(), { headers });
```

按扩展名给 MIME、原字节直出、**一个字节都不转**。于是 `.tiff` 被答成 `image/tiff`，
Chromium 没有 TIFF 解码器 → 加载失败 → 正文「图片无法预览」。HEIC 同理。
插件里那段无损转码只能救工具行，救不了正文——这是结构性缺陷，与 sharp 是否可用无关。

**修法**：正文不再指向原文件，改指一个**浏览器能直接渲染的副本**。

- 新增 `ensureViewable(item, width)`：对每个本地文件，如果格式是 Chromium 解不了的
  （`.tif`/`.tiff`/`.heic`/`.heif`/`.avif` 之外的非渲染格式），用 sharp 转一份到自动缓存目录——
  无损源出 PNG，其余出 WebP q92。
- 新增 `headBytes(file, n)`：判 magic 只读头 16 字节。不能为了看 4 个字节把 60 MB 的
  TIFF 整个读进内存（第一版这么写的，已改）。
- `bodyPath()` 优先 `item.viewPath`：正文指向转码副本，`localPath` 仍保留原文件
  （下载、复查、将来重新转码都还要它）。`viewPath` 被缓存清理删掉时自动回退，不会发出死路径。
- **字节上限收缩循环**：宿主 `api/file` 按 `attachments.imageLimits.maxImageBytes`
  流式输出，默认 **20 MB**，超了答 413，正文同样显示「图片无法预览」。
  一张 TIFF 图表按原尺寸转 PNG 轻松到 60 MB，所以转码后仍 >16 MB 就按 0.7 递减宽度重转，
  最多 5 轮，到 1024 为止；还不达标就明确报错而不是发出去。
- **顺手把「后缀是图片、内容不是图片」的就地剔除**：转码前用 `headBytes` 验 magic，
  伪装成 `.jpg` 的 CDN 错误页在正文交付前就被拦下，并在 note 里说明是「内容却不是图片
  （多半是图源返回的错误页）」，而不是笼统的「转码失败」。
- 全部图都不可交付时明确抛错，并**分别**说明两种原因：TIFF/HEIC 需要 sharp；
  或图源返回的是错误页、建议换关键词。

**验收**：`node test/probe-viewable-body.mjs` → 32/32。它不看「插件能不能转码」
（`probe-dep-resolve` 已测），只看**交付给正文的那个路径指向的文件，浏览器能不能直接渲染**：
真的 `apply()`、真的 `execute()`，TIFF 进来的 `markdown` 必须指向 PNG 且 magic 是 `89504e47`，
`.heic` 必须指向 WebP 且 magic 是 `52494646`，普通 PNG 不许被无谓转码，
伪装成 `.jpg` 的 HTML 必须被拒。`node test/run-all.mjs --full` → 18 套件全绿。

**教训**：1.8.4 修的 sharp 是真问题，但它只解释「工具行也不显示」。我拿工具行的修复
去解释正文的症状，没有先证明两者是同一条链路——同一个错误在 sharp 之前那次
（把探测失败当成可加载）已经犯过一次。**症状在正文，就得从正文那条链路取证。**

### 顺带：`display_image` 返回值新增 `viewPath`

`output.schema.images.items.properties` 加了 `viewPath: { type: "string" }`
（`additionalProperties: false`，漏声明会让整条结果被校验器丢弃——1.8.2 就是这么整条作废的）。

## 1.8.4 — 2026-10-21

### 🔴 修：TIFF / HEIC 一律「图片无法预览」——插件装成 Junction 后依赖加载不到

**症状**：`display_image(path="...fixture.tiff")` 返回的正文里只有一行「图片无法预览」。

**根因**：这张 TIFF 不是特例，**所有 TIFF/HEIC 都显示不出来**。启动日志早就写了答案：

```
image-gallery: serving from C:\Users\<user>\.dsh\uploads (sharp: unavailable)
```

`sharp` 是把 TIFF/HEIC 转成浏览器能画的格式的唯一手段。它不可用，这两种格式就只能以
`application/octet-stream` 原样吐给浏览器 —— 于是显示失败。

**为什么不可用**：1.8.1 起插件在三个 profile 里都装成**目录 Junction**
（`profiles/<name>/node_modules/dsh-chat-image-lightbox` → `.dsh/local-plugins/dsh-chat-image-lightbox`）。
Node 解析 `require` 用的是模块的**真实路径**、不是链接路径，所以
`createRequire(import.meta.url)("sharp")` 从 `local-plugins/` 一路往上找，
而 `sharp` / `undici` 都在 `profiles/<name>/node_modules` —— 正好被链接从解析链上抹掉了。

实测（`require.resolve` 逐项验）：

| 依赖 | 修复前 | 真实位置 |
|---|---|---|
| `sharp` | ❌ MISSING | `profiles/<name>/node_modules/sharp` 0.35.5（libvips 8.18.7 可用） |
| `undici` | ❌ MISSING | `profiles/<name>/node_modules/undici` 7.30.0 |
| `@deepseek-ai/dsh-tools` | ✅ OK | 走 harness 自己的链 |

**修复**：新增 `resolveDep()` / `loadDep()` 多根解析 —— 依次从
`fileURLToPath(import.meta.url)`、`process.execPath`、`EXEPATH`、`process.cwd()`
出发，每个根向上走 8 层，首个命中即缓存。`sharp`、`undici`、`defineTool` 三处全部改走它。

> 教训：**Junction / symlink 会让 `createRequire(import.meta.url)` 找错目录。**
> 依赖解析不能假设「模块目录附近一定能找到 node_modules」。

### 🔴 修：直连实际上没直连——本机 `NODE_USE_ENV_PROXY=1` 把 `fetch` 全接走了

**症状**：搜索时 duitang 的图被报成「探测失败（未验证）」并剔除，
note 写「另有 1 张无法确认可加载……已跳过不发」——**可那张图明明能打开**。

**根因**：本机 `NODE_USE_ENV_PROXY=1` 且 `HTTPS_PROXY=http://127.0.0.1:7890`，
Node 全局 `fetch` 会**自己**套上这个代理，**不传 `dispatcher` 并不等于「不走代理」**。
同一 URL、同 headers 实测：

| 走法 | 结果 |
|---|---|
| `fetch(url, {headers})` | TLS reset（000） |
| `curl --noproxy '*' url` | **200 image/jpeg** ✓ |
| `curl -x http://127.0.0.1:7890 url` | 000（TLS reset） |
| `node:https.request({agent: new https.Agent()})` | **200** ✓ |

即 duitang **只认直连、走代理必失败**。旧代码想用 `undici.Agent()` 做「直连」，
可 `undici` 根本解析不到（见上一条），`directAgent` 恒为 `null` —— 那个「直连」分支
一直是空操作，两次尝试其实都走了同一个代理。于是健康门禁把好图判成坏图。

**修复**：新增 `rawDirectGet()`（`node:https` / `node:http` + **显式 Agent**，
完全无视 env 代理，自带 5 跳重定向与超时）和 `getBytes()`（先 runtime fetch，
transport 失败再直连）。`httpGetText` / `httpGetBuffer` / `probeRemoteForBrowser`
全部改走 `getBytes`。**HTTP 状态码视为答案，不换路重试。**

> 教训：**「不传 dispatcher」≠「不走代理」。** 要真直连，必须显式 `new Agent()`
> （undici）或直接用 `node:https` —— 后者更可靠，因为它连 undici 是否存在都不依赖。

### 实测验收（都是真跑，不是推断）

转码链路（真起 HTTP 服务请求插件自己的路由，只认 content-type 与 magic bytes）：

```
TIFF        → 200 image/png   1725575B  magic 89504e47  ✓
TIFF ?raw=1 → magic 49492a00（下载保住原格式）        ✓
HEIC        → 200 image/webp  magic 52494646          ✓
JPEG        → 原样 image/jpeg magic ffd8ff            ✓
```

搜索（真实网络）：

```
query「毛晓彤」 8898ms  采用 Bing  返回 5 张  health {ok:3, sampled:4, failed:0}
query「蔡秀彬」 5817ms  采用 Bing  返回 5 张  health {ok:4, sampled:4, failed:0}
```

（`failed: 0` 说明探测不再因为代理误判而失败；`ok < sampled` 是站点真的拒绝，
会如实体现在 note 里。）

### 探针

新增 `test/probe-dep-resolve.mjs`（**24 项**）：16 条静态结构断言 + 真 `apply()`
+ **真起 HTTP 服务**请求 TIFF/PNG 验转码 + **读插件自报的 sharp 状态**。它和旧探针的区别在于——
旧探针只测「函数行为对不对」，这个探针测「依赖到底加载到了没有」。
1.8.1~1.8.3 三个版本里 `sharp` 一直是死的，而 15 个套件全绿，就是因为没人测这件事。

`test/run-all.mjs` 的 LOCAL 从 4 套件变 **5 套件**，`--full` 共 **16 套件全绿 / 0 失败**。

### 补记：探针自己也有同一个盲区（改完当场发现的）

第一版探针 23 项全绿，但它**不能**发现 sharp 坏掉。原因是我把 `depBases` / `resolveDep`
复制进探针里自己跑，测的是「复制出来的算法对不对」，而不是「插件自己拿到了没有」。

这不是假设 —— 修 `__depCache` 少写一行 `var` 的那个瞬间就是这样：`resolveDep` 每次抛
`ReferenceError`，`loadDep` 里的 `catch (e) { return null }` 把它吞成 null，sharp 静默不可用，
而探针当时仍 23/23 全绿。**同一个错误（测行为、不测真实状态）在修它的过程里又犯了一次。**

所以加了第 24 项：导入插件、`apply()`、读它自己打印的那行
`image-gallery: serving from … (sharp: available)`，只认 `available`。
鉴别力实测：把 `__depCache` 声明删掉做出坏副本，指向它跑 → **21/24**，失败的正是新加的这条，
外加两条 TIFF 转码断言（拿到 `image/tiff` 而不是 `image/png`、magic 是 `49492a00`）。


### 🔴 修：一整屏「图片无法预览」的另一条独立原因——HTML 错误页被当成 .jpg 保存并发出

这条是**验收时真发图**才发现的，脚本永远看不见：

```
C:\Users\<user>\.dsh\image-gallery-auto\image-4-go3m.jpg   14455B
前 16 字节:  0a 0a 0a 0a 0a 0a 0a 3c 21 64 6f 63 74 79 70 65
             → "\n\n\n\n\n\n\n<!doctype"
```

它被标成 `image/jpeg` 发给浏览器。浏览器解码失败 → **「图片无法预览」**。
而整条链路上没有一层报错，因为每一层都只看状态码和 `content-type`：

| 环节 | 当时检查了什么 | 漏了什么 |
|---|---|---|
| `httpGetBuffer` | `status` 是 2xx | 字节是不是图片 |
| `probeRemoteForBrowser` | `status` 2xx + `content-type` 以 `image/` 开头 | 同上 |
| `imageFileHandler` | 后缀 → `mimeFor()` | 文件内容与后缀是否一致 |

图源（CDN 拦截页）返回 **HTTP 200 + `content-type: image/jpeg` + HTML 正文** 时，
三层全部放行。于是「转存成功」的文件是个网页，用户看到一屏坏图。

**修复**：新增 `looksLikeImage(buf)`，按 **magic 字节**判定（JPEG `FFD8FF`、PNG `89504E47`、
GIF `GIF8`、WEBP `RIFF….WEBP`、TIFF `II*\0` / `MM\0*`、BMP `BM`、ISOBMFF `ftyp`），三处都接上：

- `httpGetBuffer`：非图片字节直接抛「不是图片（content-type=…，开头=…）」，且**不重试**
  （重试拿到的是同一张 HTML）；
- `probeRemoteForBrowser`：`blocked` 判定加上 `!looksLikeImage`，返回里带 `realBytes`；
- `imageFileHandler`：后缀是图片但字节不是 → **415** 并明说原因（svg/ico 豁免，它们是文本/容器格式）。

> 教训：**`200` 和 `content-type` 都不构成「这是图片」的证据，只有字节构成。**
> 一个只会「下载并写盘」的转存函数，等于把远端的错误页原样存进了自己的缓存目录。

### 🟠 修：文件名带 `%` 时取不到图，甚至把请求打死（`?abs=` 被解码两次）

`searchParams.get("abs")` **已经**做过一次 percent 解码，代码里又 `decodeURIComponent` 了一次。
两个方向实测都坏：

| 文件名 | 二次解码后 | 结果 |
|---|---|---|
| `a%20b.jpg` | `a b.jpg` | **404**（文件明明在） |
| `折扣50%的图.jpg` | `折扣50%的图` 里的 `%的` 不是合法转义 | **URIError，未捕获，请求直接崩** |

**修复**：优先用 `searchParams` 给出的值；只有它在磁盘上不存在时，才尝试再解一次
（兼容仍传双编码路径的调用方）；二次解码抛错时答 **400**，绝不让异常穿出 handler。

> 教训：`searchParams` 的值是**已解码**的。对它再 `decodeURIComponent` 不是「保险」，
> 是把所有合法含有 `%` 的文件名变成 bug。

### 验收方式：真发图，不只看脚本数字

这一版的三条问题里有两条是**只有真发图才能看见**的（TIFF 显示失败、缓存里躺着 HTML）。
所以验收改成把每种图**真发进对话正文**，并另配一个端到端脚本 `<local-temp>\lightbox-lab\verify-all-forms.mjs`，
用插件自己的 handler 逐格式核对浏览器实际会收到的 `content-type` 与 magic bytes：

| 形态 | 结果 |
|---|---|
| TIFF（`fixture.tiff`） | 200 `image/png`，magic `89504e47` |
| HEIC（1080×1619） | 200 `image/webp`，magic `52494646` |
| JPEG / PNG / WEBP 原图 | 原样返回，magic 正确 |
| 目录多图（并列网格） | 6 张全部 200 |
| 文件名含空格 / `%20` / 中文 + `%` | 全部 200（修复前 404 或崩） |
| 远程直链 URL | 原样直传 |
| 关键词搜图 | Bing 4 张；被拒的 1 张转存后正常显示 |

### 新增探针 `test/probe-serve-integrity.mjs`（33 项）

10 条静态结构断言 + `looksLikeImage` 对 8 种真格式 / 4 种非图片字节的行为断言
+ 用假 `getBytes` 喂「200 + `image/jpeg` + HTML」等 5 种响应验 `httpGetBuffer` 的判断
+ **真起 HTTP 服务**验含 `%` 的文件名与伪装文件（其中 PNG 素材是手写的最小合法 PNG，不依赖 sharp）。

鉴别力实测：把 `looksLikeImage` 改成恒 `true` 造坏副本 → **失败 8 项**（25/33），
失败的正是「HTML 被拒」「415」「说明原因」几条。`run-all --full` 现在 **17 套件全绿**。

## 1.8.3 — 2026-10-21

### 🟠 修：健康门禁把「探测失败」当成「可加载」，抽样 4/4 全绿却仍有坏图

**症状**：`display_image(query="毛晓彤")` 返回的 note 写着
「图源：Bing 图片（抽样 4 张，4 张可加载）」，但正文里 5 张图有 3 张加载失败。

**根因**：`probeRemoteForBrowser()` 有三种返回形态，`sampleSourceHealth()` 只数了两种：

| 形态 | 含义 | 1.8.1/1.8.2 的算法 | 应该算 |
|---|---|---|---|
| `{blocked:true}` | 站点明确拒绝（非 2xx / 不是图片） | 拦截 | 不可加载 |
| `{blocked:false}` | 拿到 2xx 且 content-type 是 image/* | ✅ 可加载 | 可加载 |
| `{blocked:false, error:...}` | **网络/TLS 失败，根本没探到** | **❌ 也算可加载** | 不可加载（未验证） |

第三种当初是刻意留的（注释原文「A genuine network failure is not proof of hotlink protection:
leave it.」）——**不判它防盗链是对的，但顺手把它算成「可加载」是错的**。
实测（1.8.3 取证，真搜一次）：

```
note 原值：图源：Bing 图片（抽样 4 张，4 张可加载）
逐张实测：200 image/jpeg  ✓
          200 image/jpeg  ✓
          fetch failed    ✗  ← 却被算进「可加载」
          fetch failed    ✗
```

直接后果：**图源健康门禁（ratio < 0.3 换源）被这类失败稀释**，明明一半图打不开，
`ratio` 仍是 1.0，于是不换源、也不在 note 里说一句——用户看到的还是坏图，
而 note 还向他保证「4 张可加载」。这正是 1.8.1 想根治的那个谎言的最后一个出口。

**修复**：

- `sampleSourceHealth()` 三种结果分开计数，返回 `{sampled, ok, failed, blocked, ratio}`，
  **`ratio` 只由「确认取到 2xx 图片」的张数决定**；
- `failed` 不写回 `blocked`（探测失败不是防盗链证据，转存路径不该被它触发）；
- 换源原因里如实区分：「N 张被站点拦截」vs「N 张探测失败（网络/TLS 未通，未验证）」；
- note 同样分列：`抽样 4 张，3 张可加载，1 张探测失败（未验证）`。

**探针**：`probe-source-health.mjs` 37 → **45** 项，新增 8 条，其中三条是这次的等价输入：
`1 张被拦 + 2 张探测失败 → ok=1 / failed=2 / ratio=0.25`（低于 0.3 必须换源）、
`探测失败不算可加载`、`不可加载的图必须从结果里剔除`。

**同时修掉同一根源的第二个出口**：`ratio` 数对了还不够 —— 被拦/探测失败的图原先**照样发出去**，
只是 note 里加一句「会显示为加载失败」。用户要的是图，不是道歉。现在：

- 探测失败（`{blocked:false, error}`）标记 `unverified`，**与 `blocked` 一起进转存队列**（下载也许能成）；
- 转存也失败的，**直接从结果里剔除不发**（`picked.splice`），note 写明「另有 N 张无法确认可加载……已跳过不发」；
- `save_to` 分支同理：下载失败的图不再留在结果里（原先只报「失败 N 张」但坏图照样上屏）；
- 一张都不剩时**抛错**（「图源返回的 N 张图片全部无法确认可加载」），而不是返回一屏「图片无法预览」；
- `unverified` 已同步声明进 `output.schema`（`additionalProperties:false`，漏了就是 1.8.2 那个整条作废的坑）。

**实测（真搜「毛晓彤」，4 张结果逐张 curl 复核）**：

```
修复前：抽样 4 张，4 张可加载 → 实际 2 张 fetch failed 仍上屏
修复后：抽样 4 张，3 张可加载，1 张探测失败（未验证）；另有 1 张……已跳过不发
        发出 4 张 → 逐张实测全部 200 image/jpeg ✓
```

注意：duitang / renwuji 这类站点在本机会被 TLS 层直接断开（`Client network socket disconnected
before secure TLS connection was established`，curl 与 7890 代理同样不通），所以它们的图**必然**
进不了结果 —— 这是真实网络状况，现在会如实说出来，而不是假装成功。

**回归**：`node test/run-all.mjs --full` → **15 套件全绿 / 0 失败**；
`IG_TOOL_ONLINE=1 node test/probe-tool-result.mjs` → **45/45**（真搜一次，过宿主两道闸门）。

## 1.8.2 — 2026-10-21

### 🔴 修：搜图 100% 报错——返回值被 DSH 两道闸门整条丢弃（1.8.1 引入的回归）

**症状（用户重启后实测）**：

- `display_image(query="毛晓彤")`、`display_image(query="猫")`（复现 2 次）→
  `Error: tool "display_image" returned invalid output: value is not lossless JSON` —— 一张图都发不出来。
- `display_image(query="毛晓彤", source="huaban")` →
  `Error: ... "value.images[0].rescueError" is not a declared property (additionalProperties: false)`。

**根因：宿主对工具返回值有两道独立闸门，任一处不过就丢弃整条结果**（读 DSH 宿主 `app.asar` 源码证实）：

1. **无损 JSON**：`visitJsonValue` 要求每个键可枚举、数字 `Number.isFinite` 且 `!== -0`；源码注释原文
   `"Nested \`undefined\`, \`NaN\`, and infinities stay rejected."`
2. **`output.schema` + `additionalProperties: false`**：返回值出现未声明字段，整条结果作废。

对上 1.8.1 的两处改动：

- 1.8.1 把 Bing 提到 `SOURCES` 首位，而 **Bing 结果不带宽高**，旧映射写的是
  `width: typeof r.width === "number" ? r.width : undefined` → 每次搜图都带 undefined 键 → 闸门①拒收。
- 1.8.1 新加的 `it.rescueError = ...`（本意是把静默失败如实说出来）忘了在
  `output.schema.images.items.properties` 里声明 → 闸门②拒收。

**为什么 1.8.1 的 14 套件全绿却没挡住**：旧探针只测到 `searchImages` 这一层函数，
**从不构造真实工具返回值**，也就从不经过宿主校验。这是探针的盲区，不是运气不好。

**修复**：

- `output.schema.images.items.properties` 补上 `rescueError: { type: "string" }`；
- 宽高改为「先建 item，再 `if (Number.isFinite(...))` 写入」，不再写 undefined 键；
- 新增 `lossless()` 兜底：返回值出栈前递归清洗 undefined / NaN / ±Infinity / -0
  （数组内坏值补 null，带 ancestors Set 防自引用炸栈）；
- 新增 `truncateSafe()`：截断标题时避免切断 UTF-16 代理对（emoji）。

**新探针 `test/probe-tool-result.mjs`（离线 39 / 在线 45）**：真 `apply()` 注册工具 + 真 `execute()`，
再把返回值喂给**复刻的宿主两道闸门**。负控用「从 schema 里删掉 rescueError 的 reduced schema」
复现 1.8.1 形状——拿现 schema 做负控等于自欺（第一版就是这么写的，已改）。
`IG_TOOL_ONLINE=1` 真搜「毛晓彤」→ 45/45，返回值通过两道闸门。

**顺带钉死一条**：本地分支的 `images[].url` 是**根相对** `/images/?abs=…`，探针显式断言
「不得出现绝对 URL」——桌面端 `port: 0` 每次重启换端口，绝对 URL 必然失效。

**回归**：`node test/run-all.mjs --full` → **15 套件全绿 / 0 失败**。

## 1.8.1 — 2026-10-21

### 🐞 修：搜索图源「有结果」被当成「结果能用」，花瓣全坏时一张图都发不出来

**症状**：`display_image(query="毛晓彤", limit=5)` 要等 **18 秒**，然后返回 5 张图，但对话里**全部显示为加载失败**；`save_to` 保存 **0/5**。

**根因是一条假设错了**，不是某个函数写错：

```js
// 旧 searchImages
var clean = filterResults(found, query);
if (clean.length) return { images: clean.slice(0, want), ... };   // ← 「非空」就判定这个源可用
```

花瓣（huaban）的搜索 API 一直返回 200 + 20 条结果；**但它所有图片链接都返回 HTTP 567**（腾讯 EdgeOne 的安全策略拦截页）。于是：

1. 花瓣「有结果」→ 立即 `return`，**永远不会降级到 Bing**
2. `probeRemoteForBrowser` 判定 5 张全 blocked → 逐张转存（串行，10 张 18.4 秒）
3. 转存走同一个 CDN，**同样 567** → `catch (e3) {}` **空 catch 静默吞掉**
4. 图片 URL 保持原样 → 浏览器也加载不了 → 正文显示「失败 · 文件名」

**实测证据（10-21，本机）**

| 探测 | 结果 |
|---|---|
| `api.huaban.com/search/file` | 200，20 pins |
| 花瓣图片 URL（5 种 auth_key 变体） | **全 567** |
| 花瓣图片 URL（4 种 referer / UA / cookie / 代理直连） | **全 567** |
| `pic.sogou.com` API | 200，但 body 只有 40 字节 `{"status":1,"info":"forbid","data":null}` |
| `cn.bing.com` 直连 | 2 次里 1 次 TLS 断连（`Client network socket disconnected...`） |
| `cn.bing.com` 走 7890 代理 | 2/2 成功，35 hits |

**修复（`lib/index.js`，4 处）**

1. **图源健康度采样**（新增 `sampleSourceHealth`）：每个源抽 4 张真探一次，可加载率 < 30% 就记原因、继续下一个源。所有源都不达标时退回可加载率最高者，并标 `degraded: true` 如实告知 —— **不再把坏图当成好图交付**。
2. **图源顺序调整**：`Bing → 花瓣 → 搜狗`（花瓣本轮实测 0% 可加载，不该再排第一）。
3. **转存改 4 路并发**（新增 `mapLimit`）：10 张 18.4 秒 → 同等工作量约四分之一时间。已抽样的图不再重复 probe（每张少一次往返）。
4. **失败必须说出来**：转存失败的图记 `rescueError`，并在 `note` 里写明「有 N 张被原站点拦截且无法转存，对话里会显示为加载失败」，而不是空 catch。搜狗 `forbid` 也从静默变成明确报错。

**顺带修的一个卫生问题**：`~/.dsh/image-gallery-auto`（自动转存目录）**只写不删**，实测已累积 129 个文件 / 187 MB，最早的是 9 月 28 日。新增 `pruneAutoCache()`：超过 500 文件或 512 MB 就从最旧的开始删，每次转存前执行一次。

**`httpGetText` 加了 1 次重试**：Bing 直连实测约一半概率在建 TLS 时被断开，一次重试就把这个源从「时好时坏」变成「稳定可用」。HTTP 状态码类错误不重试（那是服务端给的答案，重试不会变）。

### 🧪 回归

`node test/run-all.mjs --full` → **14 套件全绿 / 0 失败**（新增 `test/probe-source-health.mjs` 37 项）。

新探针的鉴别力是**实测过的**，不是声称的：对 1.8.0 的 `lib/index.js`（`git show 13a1b49:lib/index.js`）跑同一套断言 → **4/22 通过**；对新代码 → **37/37**。通过的那 4 项全是「不许回退」类断言（`bodyMarkdown` 引用式 + salt + `localUrl` 不用绝对 URL），1.8.0 本来就有，符合预期。

端到端真跑（`E:/tmp/lightbox-lab/live_search_e2e.mjs`，真实网络）：

| query | 采用图源 | 抽样健康度 | 返回图可加载 |
|---|---|---|---|
| 毛晓彤 | Bing 图片（**自动降级成功**） | 4/4 | 3/3 |
| 蔡秀彬 | Bing 图片 | 4/4 | 2/3 |

强制 `source=huaban`（全 567 现场）→ `degraded: true` + 「4 张抽样仅 0 张可加载」，行为正确。

### 📌 本轮的三条教训

1. **「有结果」≠「结果能用」**。`if (clean.length) return` 这种写法在数据源降级时会把整个功能静默变成坏图。凡是对外部数据源的「可用性」判断，都要落到端到端可观测的那一步（这里是「浏览器能不能加载」），不能停在中间态。
2. **空 `catch {}` 是有毒的**。`catch (e3) {}` 让「转存失败」这个关键事实彻底消失，用户只能看到坏图，而日志里一片安静。哪怕不处理，也要把 `e.message` 记到对象上，并且**在用户能看到的 note 里说出来**。
3. **探针必须先证明它有鉴别力**。只对当前代码跑一遍全绿，等于什么都没验证 —— 可能是断言太松、可能是关键字没搜到。把旧版源码喂给新探针（`IG_SRC` 环境变量），看它是否**大量失败**，才是「这个探针真的在查东西」的证据。

---

## 1.8.0 — 2026-10-20

### 🐞 修：两个常驻节点长期占用 `role="dialog"`，会让别的插件把界面卡成不可点

**症状（不是本插件可见，而是别人的插件坏了）**

用户报「设置点了没反应」，整个界面点不动。真实的因果链不在本插件里，但**起点在本插件**：

```js
// Agents AnyWhere 的关闭回调首行
if (document.querySelectorAll('[role="dialog"]').length > 1) return;
```

它会先给 `#root` 加 `inert`，关闭时再撤掉。上面那行闸门一旦为真，`✕` 被**静默吞掉**，`inert` 就撤不掉 —— 全应用点击失效。

本插件有两个**常驻 `<body>`** 的节点，关闭时只是 `display:none` / `visibility:hidden`：

| 节点 | 何时创建 | 原实现的错误 |
|---|---|---|
| `.dsh-ig-backdrop`（图片查看器外壳） | 首次打开图片时 | 创建即挂 `role="dialog"`，此后**永不摘除** |
| `.dsh-ig-pop`（工具栏面板） | **mount 阶段**（要塞 4 个真实控件进去） | 创建即挂 `role="dialog"`，用户可能**一辈子不点开**它 |

`display:none` / `visibility:hidden` **不会**让 `querySelectorAll` 漏掉节点。于是「常驻 2 个 + 别人的弹窗 1 个」= 3 > 1，闸门永远为真。

**修复（`lib/client.js` 五处）**

- `ensureLightbox()` / `ensurePopover()`：**创建时不挂 `role`**，只保留 `aria-label`（可发现性不丢）
- `open()` / `openPopover()`：装 `role="dialog"` + `aria-modal="true"`
- `close()` / `closePopover()`：摘 `role` / `aria-modal` / `tabindex`

无障碍语义跟着**可见性**走，而不是跟着**创建**走。

**验证：`test/probe-poprole.mjs`（15 项，且证明有鉴别力）**

从 bundle 抠出真实的 `ensurePopover` / `openPopover` / `closePopover`，配最小 DOM 桩跑三态：

| 断言 | 修复前 | 修复后 |
|---|---|---|
| T1 创建后不得带 `role` | **FAIL** `role=dialog` | PASS `null` |
| T1 创建后全局弹窗计数 = 0 | **FAIL** `count=1` | PASS `count=0` |
| T1 保留 `aria-label` | PASS | PASS |
| T2 打开后 `role`/`aria-modal` | 部分 FAIL | PASS |
| T3 关闭后必须摘掉 | **FAIL** `role=dialog` | PASS |
| T3 关闭后计数 = 0 | **FAIL** `count=1` | PASS |
| T4 第二次打开语义不丢 | PASS | PASS |

**鉴别力自证**：`LB_SRC=<修复前文件> node test/probe-poprole.mjs` → **10 通过 / 5 失败**；对当前代码 → **15 通过 / 0 失败**。一个新探针在修复后全绿只能说明「没坏」，必须拿它跑修复前版本、跑红，才算真的在测这件事。

### 🐞 修：同一条消息里两次 `display_image`，第二组图会显示成第一组

正文改引用式后，标签原本是**裸 1 基序号**（`[1]:`、`[2]:`…）。序号只在**单次调用内**唯一，而一条回复里放多次调用是常态（投递铁律就要求「每批图各自成段」）。两次调用都发 `[1]:` 时，mdast **保留最早的 definition** —— 第二组图静默指向第一组的文件。

修复：标签加 3 位 base-36 盐（`var salt = Math.random().toString(36).slice(2,5) || "z9"`，`label = salt + (i+1)`）。代价是流式字面量从 8 字符升到 11 字符（`![图1][k3f1`）；收益是避免「显示错图」，这个交换成立。

### 🧪 测试迁移（不是产品缺陷）

- `regress.mjs`：正文从内联 `![](dest)` 改为引用式后，抽取器同步重写（先收定义行、再按文档序回填），并新增「两次调用标签唯一性」断言块 → **10/10**
- `bodyurl.mjs`：`bodyUrl` 已重命名为 `bodyPath`（返回 `{local, value}`），单元层改按对象比较 → **12/12**

### 同步内容

- `package.json` `version` 1.7.9 → **1.8.0**
- 新增 `test/probe-poprole.mjs`、`test/probe-rowclear.mjs`

### 教训

1. **「成对实现」不等于「成对执行」**。`openPopover`/`closePopover` 看着完全对称、读码挑不出毛病；漏的是**第三条路径 —— 创建**。凡是「创建 → 打开 → 关闭」三态的资源，准入属性只能在**打开**时给，不能在**创建**时给。
2. **常驻节点 + 全局角色 = 生态级 bug**。`display:none` 挡得住眼睛，挡不住 `querySelectorAll`。任何插件只要用「数弹窗」做闸门，就会被这个幽灵节点永久带偏。
3. **探针必须自证有鉴别力**。本轮第一版探针是**假绿**：`ensurePopover()` 根本没被执行（桩里 `mod` 取成了 factory 函数本身，`apply` 落到 `Function.prototype.apply`），`count=0` 是「什么都没创建」而不是「创建了但没有 role」。改成抠函数源码 + 受控作用域后，才对修复前版本跑出 5 红。
4. **两个分支会悄悄分叉**：这两个修复一度只存在于 web 的 `node_modules`（1.7.10 / 1.7.11），**从未进过 main、也从未发到 npm**（npm `versions` 尾部就是 `1.7.9`）。只比「本地 vs 实装」两方是查不出来的。

### 固化：已验证基线 + 一键回归 + 完整备份

用户提出「我担心你读对话漏记录，把已经好的版本弄没了，后续还需要在这些好的基础上改，你最好备份下」。
这不是一次性的备份请求，而是要求把「什么已经验收过、不许回退」变成**代码仓库里的硬约束**。

**新增 `docs/VERIFIED-BASELINE.md`（236 行）** —— 把验收状态写死在代码坐标上：

| 章节 | 内容 |
|---|---|
| 零、三条铁律 | 不许回退已验收功能／改完必须跑全绿／改布局函数前先读保护坐标 |
| 一、已验收功能表 | 10 条，每条带**验收证据**（用户原话 seq）与实现位置 |
| 二、受保护代码坐标 | `tickThumb` 的「只用 `parentElement` 不用 `closest()`」、`hasText` 判定、`markGridHosts` 补齐逻辑、`markRowClears` 的四条要点、布局 CSS 全量、正文拼装 6 个函数 |
| 三、宿主行为约束 | 正文图链路全图、流式期为何物理上出不了本地图、为何会闪字面量、为何路径已 0 泄漏 |
| 四、回归测试基线 | 自带探针 + 实验室 11 套件 + 依赖说明 |
| 五、版本分叉风险 | 5 个位置的真实版本对照表 |
| 六、备份与恢复 | 三条恢复路径（git reset / bundle clone / zip 解压） |
| 七、改动检查清单 | 10 条，含「发布前单独取得用户授权」 |

**新增 `test/run-all.mjs` —— 一条命令跑完全部回归**：

```bash
node test/run-all.mjs          # 插件自带探针（2 套）
node test/run-all.mjs --full   # 再加实验室 11 套件
```

- 各套件输出格式不统一（`通过 10 / 失败 0`、`结果 7/7`、`15 通过 / 0 失败`、`18/18 通过`），脚本按优先级依次尝试解析，最后回退到数 `✓`。
- 依赖缺失时报 `SKIP` 而**不是假装通过**。
- 退出码 0/1，可直接接 CI。
- 实测：`--full` → **13 套件全绿，0 失败**。

**完整备份**（`C:\Users\<user>\.dsh\backups\dsh-chat-image-lightbox-1.8.0-20261020-221302\`）：

| 文件 | 作用 |
|---|---|
| `source-1.8.0-5c4433c.zip` | 完整源码（`git archive`，27 文件） |
| `repo-1.8.0-all-branches.bundle` | 完整 git 历史（所有分支 + tag），`.git` 损坏时用它重建 |
| `files\` | 5 个关键文件散装副本 |
| `testlab\` | 144 个探针/实验脚本 |
| `lab-full\` | `extracted`（宿主源码抠取）+ `mdlab`（mdast）+ `node_modules` |
| `SHA256.txt` | 9 个文件校验和 |

同步打了 git tag **`v1.8.0-verified`**（指向 `5c4433c`），一条 `git reset --hard v1.8.0-verified` 即可回到验收态。

### 教训（补充）

5. **「改完记得跑测试」靠记忆一定会漏**。旧方案是散在 `<local-temp>\lightbox-lab` 的 11 个脚本，没有任何清单，改动者只能凭印象挑几个跑（本轮之前就出现过只跑 4 个就宣称全绿）。做成 `run-all.mjs` + 固定期望数（`expect` 字段）后，"少跑"和"跑少了"都会暴露。
6. **备份不是拷一份 zip 就完事**。真正的风险是「回不去」：只拷源码 ⇒ 丢了 git 历史；只拷 git ⇒ `.git` 损坏时全丢；只拷关键文件 ⇒ 测试脚本没了、改完无法验证。所以本轮存了三层（zip / bundle / 散装）+ 测试资产 + 依赖。

## 1.7.9 — 2026-10-19

### 文档与代码对齐（无功能改动）

逐条核对 README / locale / package.json 与 `lib/index.js` / `lib/client.js` 的真实行为，修正 5 处不符。

| # | 位置 | 原写法 | 实际行为 | 取证 |
|---|---|---|---|---|
| 1 | README.md:190 / :206 / :361 / :377（中英共 4 处） | 教用户写 `![x](http://127.0.0.1:<port>/images/…)` | **这正是 1.7.7 修掉的故障写法**。桌面端页面 origin 是 `dsh-app://app`，绝对回环地址是跨源，Chromium 在渲染进程直接拦，请求到不了 webServer。必须用站内根相对 `/images/?abs=…` | 1.7.7 探针实测：相对路径 `200 / image/webp / nw=120 nh=213`；绝对 `fetch` 抛 `TypeError: Failed to fetch`、`img onerror` |
| 2 | README.md API 表（中英各一份） | 只列 3 条路由 | 实际 **5 条**，漏 `/api/image-gallery/reveal`（POST，在文件管理器定位）与 `/api/image-gallery/diag`（POST，客户端调试日志） | `lib/index.js:1044-1048` `webServer.register` 五处 |
| 3 | README.md:42-43 / :312 / :491 | 「DSH **2.0.14** 及以上」「已在 DSH NEXT **2.0.15** 验证」 | 与 `package.json` 不符：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]` 都是 **`>=0.1.7-rc.1`**（不硬绑内核版本）。实测环境是 **2.0.18-next** | `package.json` `engines.dsh`；asar 读 `/package.json` = `dsh-desktop-next 2.0.18-next` |
| 4 | README.md:147 / :331 | 「再点一次缩回」 | `lib/client.js:646-651`：`zoomScale > 1` 时点击图片是 **`close()` 关闭灯箱**，不是缩回原比例 | `lightboxImg.addEventListener("click", …)` → `if (zoomScale > 1) { close(); return; }` |
| 5 | `locale/zh.json:4` / `locale/en.json:4` | 「支持缩放、多列布局与一键隐藏图片」 | 漏了 TIFF/HEIC 无损转码、防盗链自动转存、下载另存、左右翻页、图片投递铁律 | 与 `package.json` description 逐项比对 |

### 同步内容

- `package.json` `version` 1.7.8 → **1.7.9**
- `locale/zh.json` / `locale/en.json` 的 `meta.description` 重写（补齐转码 / 转存 / 下载翻页 / 投递铁律）
- README 中英两侧各 5 处修正

### 教训

1. **修复代码后必须回头改文档**：1.7.7 把 URL 改成根相对是正确修复，但 README 里 4 处教学示例仍写着旧写法，等于**官方文档在教用户触发同一个 bug**。这类「文档残留正好是刚修掉的坑」最难被用户识别——他们照文档写，然后报「还是显示不出来」。
2. **版本下限要抄 `package.json`，不要凭印象**：README 写 2.0.14 是历史遗留，而包实际声明 `>=0.1.7-rc.1`。后者才是 npm 安装时真正生效的约束。
3. API 表这类清单必须用 `grep webServer.register` 生成，手写必然漏。

## 1.7.8 — 2026-10-18

### 图片投递铁律（防"以为没发图"）

**问题**：图片渲染修好后仍然存在人机沟通层面的漏洞——`display_image` 的图只出现在**工具调用行**里，而工具行默认是折叠的。用户上下滚动正文时看不到折叠区里的内容，于是合理地认为"你根本没发图"。这不是渲染 bug，是**交付契约缺失**。

**修复**：插件宿主半边新增一条常驻 system prompt section（`image-gallery:delivery-law`，order 1500，503 字符），强制模型遵守：

1. 交付图片必须写在**回复正文**里（`![](…)` markdown），不得只依赖工具调用行。
2. 一次发多张时正文按序逐个粘贴，不许写成「见上文」「已发送 N 张」。
3. 路径不是图、链接文本不是图。
4. 工具返回的 markdown 就是最终形态，原样贴，不改写、不加反引号。

**为什么用 prompt section 而不是技能**：技能是按需加载的，prompt section 是常驻的——装插件即生效，不依赖任何技能被加载。

**关闭方式**：在 profile 的 cordis patch 里给本插件加 `config.injectImageLaw: false`。

**实现细节**：
- `inject` 从 `["webServer","tools"]` 扩展为 `["webServer","tools","systemPrompt"]`。
- `apply(ctx)` → `apply(ctx, config)`。
- 注册走 `ctx.effect(...)`，随插件 dispose 一起回收；`systemPrompt` 服务缺失时降级为 `logger.warn` 而非崩溃。
- 用 mock ctx 实跑 `apply` 验证：`SECTION name=image-gallery:delivery-law order=1500 chars=503` 正常注册，5 条路由与 `display_image` 工具注册均不受影响。

### Enforce image delivery in the conversation body

**Problem**: even after the rendering fix, a `display_image` picture only lived inside the (collapsed by default) tool call row. Scrolling the transcript, the user sees no image and concludes nothing was sent.

**Fix**: the host half now registers a resident system-prompt section (`image-gallery:delivery-law`, order 1500, 503 chars) that requires the model to (1) put every delivered image in the reply body as `![](…)`, (2) paste them one by one when sending several, (3) never treat a file path or a bare link as a delivered image, and (4) paste the tool's markdown verbatim.

**Why a prompt section, not a skill**: skills are loaded on demand; a prompt section is resident, so installing the plugin is enough.

**Opt out**: set `config.injectImageLaw: false` on the plugin's row in the profile patch.

## 1.7.7 — 2026-10-18

### 桌面端图片不显示（根因修复）

**症状**：DSH 桌面端对话里，`display_image` 的图片变成 `🔧 工具调用 · display_image` 折叠行，图片完全不出现；同一张图用 `/images/?abs=...` 相对路径却能正常加载。

**根因**：桌面端外壳把页面跑在自定义协议 `dsh-app://app` 下（`location.origin === "dsh-app://app"`、`location.port === ""`）。宿主半边 `baseUrl()` 产出的绝对 URL `http://127.0.0.1:<port>/images/...` 因此是**跨源请求**，Chromium 在渲染进程里直接拒绝——实测 `fetch` 得到 `TypeError: Failed to fetch`、`<img>` 触发 `error`，请求根本没离开渲染进程，所以宿主日志里 `/images/` 命中数为 0。

**修复**：所有面向浏览器的一半都改用**根相对路径**。
- `lib/index.js`：`baseUrl()` 返回 `""`，`localUrl()` 于是产出 `/images/?abs=...`。页面与路由在桌面自定义协议和网页端都同源，相对路径两边都对。
- `lib/client.js`：`igImageUrls()` 正则放宽为 `(?:https?://|/)`，接受根相对 markdown 源；`igDiag()` 的 POST 目标改 `/api/image-gallery/diag`。

**为何不能"继续用端口"**：自定义协议源到 `127.0.0.1` 的跳转属 Chromium 的私有网络访问限制，补端口无用；只有同源相对路径可靠。

**验证**：探针在真实页面里对比两种形式——相对 `/images/?abs=...` → `200 image/webp`，200x355，27116 bytes，`img.onload` 触发；绝对 `http://127.0.0.1:<port>/images/?abs=...` → `Failed to fetch` + `img.onerror`。

### Desktop: images did not render (root-cause fix)

**Symptom**: in the DSH desktop app a `display_image` picture collapsed into a `Tool call · display_image` row instead of the image, while the very same file loaded fine through a root-relative `/images/?abs=...` URL.

**Root cause**: the desktop shell serves the conversation from the custom protocol `dsh-app://app` (`location.origin === "dsh-app://app"`, `location.port === ""`). The host half's `baseUrl()` produced absolute `http://127.0.0.1:<port>/images/...` URLs, which are **cross-origin** from that scheme and are rejected inside the renderer — measured `fetch` → `TypeError: Failed to fetch`, `<img>` → `error`, and the request never reached the server (zero `/images/` hits in the host log).

**Fix**: every browser-facing piece now emits **root-relative** URLs.
- `lib/index.js`: `baseUrl()` returns `""`, so `localUrl()` yields `/images/?abs=...`. Route and page share an origin on both the desktop custom protocol and the web build.
- `lib/client.js`: `igImageUrls()` now accepts `(?:https?://|/)` sources, and `igDiag()` posts to `/api/image-gallery/diag`.

**Why the port cannot be kept**: a custom-scheme origin reaching `127.0.0.1` trips Chromium's private-network rules; only a same-origin relative path is reliable.

**Verification**: an in-page probe compared both forms — relative `/images/?abs=...` → `200 image/webp`, 200x355, 27116 bytes, `img.onload` fired; absolute `http://127.0.0.1:<port>/images/?abs=...` → `Failed to fetch` + `img.onerror`.

## 1.7.6 — 2026-10-14

### 合规性改进（无功能改动）

本次为**纯元数据与文档改动，未触碰任何运行代码**（`lib/*.js` 与上一版逐字节一致）：

- **包元数据**：`engines.node` 对齐 DSH 运行时（`^22.19.0 || >=24.0.0`）；补 `packageManager`；`files` 白名单补上裸目录 `lib`、`locale/*.json`、`icon.svg` 与多语言 README；`exports` 补 `./locale/*.json` 与 `./icon`。
- **交付元数据**（官方插件契约要求）：新增 `locale/en.json` 与 `locale/zh.json`（含 `meta.title` / `meta.description`），新增 `icon.svg`（插件管理器显示用图标，不再显示裸 id）。
- **多语言文档**：新增 `README-zh.md` 中文说明；`README-es/pt/hi.md` 标题与主 README 对齐。

以上改动使插件通过官方 `dsh-plugin-dev check` 全部检查项（`P=12 F=0 W=0`）。

### Compliance improvements (no functional changes)

This release is **metadata and documentation only — no runtime code was touched** (`lib/*.js` is byte-identical to the previous version):

- **Package metadata**: `engines.node` aligned with the DSH runtime (`^22.19.0 || >=24.0.0`); `packageManager` added; `files` allowlist now includes the bare `lib` directory, `locale/*.json`, `icon.svg` and the multi-language READMEs; `exports` gained `./locale/*.json` and `./icon`.
- **Display metadata** (required by the official plugin contract): added `locale/en.json` and `locale/zh.json` with `meta.title` / `meta.description`, plus `icon.svg` so the plugin manager shows a real name and icon instead of a bare id.
- **Multi-language docs**: added `README-zh.md`; `README-es/pt/hi.md` headings aligned with the main README.

With these changes the packages pass every official `dsh-plugin-dev check` item (`P=12 F=0 W=0`).

---

## 1.7.5 — fix: sharp version conflict broke image sending in DSH

- fix(deps): **`sharp` is now declared as `^0.35.3` instead of the exact
  `0.34.4`.** The DSH kernel (`@deepseek-ai/dsh-attachment-local`) depends on
  `sharp: ^0.35.3` from its very first release, so pinning `0.34.4` here forced
  **two different sharp versions into the same process**.
- Why that broke things: both sharp builds load a DLL named
  **`libvips-42.dll`** (identical filename), but they need different companions
  — `libvips-cpp-8.17.2.dll` for sharp 0.34.x vs `libvips-cpp-8.18.3.dll` for
  sharp 0.35.x. **Windows resolves DLLs by filename**, so whichever version
  loaded first won the namespace. When this plugin loaded `0.34.4` first, the
  kernel's subsequent `0.35.3` load failed with
  `ERR_DLOPEN_FAILED: The specified procedure could not be found`.
- The visible symptom was **sending any image in chat failed**, reported as
  `prompt rejected (session/agent-busy)` — a misleading wrapper the kernel uses
  for unclassified errors, which is why the real cause was hard to spot.
- **No plugin code changed.** All six sharp APIs this plugin uses
  (`metadata`, `rotate`, `resize({width, withoutEnlargement})`,
  `png({compressionLevel})`, `webp({quality})`, `toBuffer`) were verified
  compatible with 0.35.3, and the TIFF→PNG path was confirmed
  **pixel-identical** (lossless) on 0.35.3.
- The `^` range (rather than another exact pin) lets this dependency follow the
  kernel instead of drifting out of sync again.

## 1.7.4 - rename to unscoped package, official DSH peer declarations

- **Package renamed `@loyalchiiina/dsh-chat-image-lightbox` to `dsh-chat-image-lightbox`**
  (unscoped). The Cordis patch row `id`, `name`, and the client bundle's
  `__ModuleLoader__.load({ id })` all use the new bare name, so the three
  identities stay aligned.
- The patch row `id` was `image-gallery` and no longer matched the package
  name; it is now the full package name.
- **Added official DSH compatibility declarations.** The kernel checks
  `peerDependencies` on `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*`
  (it does **not** read `engines.dsh` - see the official
  `packages/boot/app-boot/README.md`): `peerDependencies` now declare
  `@deepseek-ai/cordis` `^4.0.2` and `@deepseek-ai/dsh` `>=0.1.7-rc.1`,
  mirrored in `devDependencies`.
- `engines.dsh` previously held a **client/shell** version (`>=2.0.14`);
  it now states the **kernel** version (`>=0.1.7-rc.1`). Note that `^0.1.7`
  would *not* match the pre-release kernel `0.1.7-rc.2`, which is why the
  range is written with an explicit pre-release floor.

No functional change to the lightbox, thumbnail grid, hide/show, TIFF/HEIC
transcoding or hotlink fallback behaviour.


## 1.7.1 — fix: display_image images vanished after a moment

- fix(client): **images rendered by the `display_image` toolview row no longer
  disappear right after they appear.** The row is a `tool.call.toolview` slot,
  not a message block, so its `<img>` elements were invisible to
  `allBlocks()`/`syncFoldState` — yet `isChatImage()` still adopted them. That
  produced a tug-of-war: the MutationObserver re-applied our class on every
  mutation while React's next render wiped `className` again, and the row
  eventually got unmounted. Symptoms: images flash once, then vanish; scrolling
  back does not restore them; image size is irrelevant.
- fix(client): the toolview `<img>` now carries `data-dsh-ig-skip="1"` plus
  `className="dsh-ig-toolimg"`, and `isChatImage()` returns early for both —
  so the enhancer leaves tool-result images alone. Regular chat images are
  unaffected.
# Changelog

## 1.7.3 — docs: feature screenshots

- docs: four screenshots added under `docs/images/` and embedded in the README, one
  section each — `lightbox.png` (full-screen viewer), `columns-3col.png` and
  `columns-multi.png` (thumbnail grid at different column counts), and
  `hide-images.png` (hide / restore).
- chore: `files[]` now lists those four images individually instead of globbing
  `docs/images/**`, so the package is not published with the older 1.8 MB hero
  image that is no longer referenced anywhere. Tarball: 2.0 MB → 1.4 MB.

No functional change; the code is identical to 1.7.2.

## 1.7.2 — thumbnails/hide finalised, jump removed, hotlink fallback, no DOM reparenting

> Verified end to end on **DSH NEXT 2.0.15**. Minimum kernel: **DSH 2.0.14**.

### ⚠️ Breaking / removed

- **removed:** the **jump-to-image** feature. Its button (`⌖`), all of its code and
  its CSS were deleted. Across iterations it stayed unreliable — it stepped
  between message *blocks* rather than pictures, so with a batch of images in one
  container it appeared to do nothing, and it landed only on the first or last
  picture. Rather than ship a control that works only sometimes, it is gone.
  The toolbar panel now holds exactly: thumbnail switch, hide switch, column field.

### 🔴 Fixed: the conversation could render completely blank

- fix(client): **never reparent React-managed DOM nodes** — this is the headline
  bug of this release. An earlier build completed the thumbnail row by moving the
  `<img>` elements into a container the plugin created (`removeChild` +
  `appendChild`). That mutates the tree underneath DSH's virtual list, and the
  host logged:

  ```
  [warn] slot entry crashed in 'conversation.chat.node': [object DOMException]
  ```

  The whole transcript then rendered as **nothing** — no pictures, no prose —
  which reads to a user as "the content was deleted". All reparenting code was
  removed. The thumbnail look is now expressed purely with classes and inline
  styles on the existing elements; no node is moved, removed or recreated.

### Fixed: hidden images no longer leave a blank band

- fix(client): hiding used to hide only the `<img>`, leaving the wrapper's own
  margins/padding and a forced `min-height: 18px` behind — a large empty band
  stayed in the conversation. Now the wrappers that exist only to hold a picture
  are hidden as well (`:has(> img)`), and the block itself is tightened to zero
  margin/padding/min-height, so the row closes up completely.

### Fixed: only conversation images are touched

- fix(client): `isChatImage()` decided purely on pixel size, so the signed-in
  **account avatar** and the sidebar glyphs — ordinary `<img>` elements — were
  adopted as chat photos and got resized/moved when thumbnails were switched on.
  A new `isInConversation()` check rejects known chrome landmarks
  (`avatar` / `userRow` / `sidebar` / `toolbar` / `navRail`) and requires an
  ancestor that looks like the message list. Anything else is skipped.

### Fixed: text no longer squeezed by the thumbnail layout

- fix(client): the block used to be given `display: grid` plus a fixed column
  count, which laid the row's **prose and tables** into grid tracks — every line
  wrapped early. Grid styling of the block was removed. Tiles float at 1/N width
  and a wrapper is only floated when it holds a picture and no text.
- fix(client): the tile wrapper is now the image's **immediate parent** only. An
  earlier version used `closest()`, which could claim a much larger container and
  displace unrelated UI.

### Fixed: `display_image` results render as images

- fix(client): `package.json` now injects `@deepseek-ai/dsh-client-ui-tool`. The
  `tool.call.toolview` slot belongs to that package, and without it in `inject`
  the keyed registration was silently skipped — so `display_image` returned
  Markdown that never became an `<img>`.

### Fixed: text/no-op freezes

- fix(client): the MutationObserver now watches `attributes` + `class` (it only
  watched `childList`, so the re-adoption path in its own callback could never
  fire).
- fix(client): `tickThumb()` / `untickThumb()` are idempotent (a per-image stamp
  records the column count already applied), and a switch pass suppresses the
  observer while it writes. Previously each write produced mutations that the
  observer answered by re-applying what the pass was removing — an endless loop
  that **froze the client** when expanding after thumbnails or typing in the
  column field.
- fix(client): the scroll-anchor correction runs **once** on the next frame. The
  earlier multi-frame version contended with the browser's own relayout and fed
  the same loop.

### Added: automatic fallback for hotlink-protected images

- feat(host): a search result can answer `200` and still fail in the browser.
  Huaban's CDN (Tencent EdgeOne) rejects any request whose `Referer` is not its
  own domain, so the picture showed as "无法预览" even though the link was good.
  The tool probes each URL the way a browser would (loopback `Referer`) and
  **re-saves only the ones that would be blocked**, into
  `~/.dsh/image-gallery-auto/`. Working links stay direct, so nothing is
  downloaded unnecessarily. The reply notes how many were re-saved.

### Changed

- change: the trigger button shows the text **「对话图显控制」**; the `🖼` glyph
  was dropped (it read as a picture thumbnail rather than a control).
- change: the column field is labelled **「缩略图显示列数」** and its value is
  saved as the **default** for later launches. Default remains **3**.
- change: the diagnostics channel (`igDiag`) is **off by default**
  (`IG_DEBUG = false`). Three of its call sites sat on the hottest paths in the
  file — every DOM mutation, every scan, every image per scan — and each one was
  a loopback POST, which made the client stutter while output streamed. Hot paths
  now test the flag before building the string.
- chore: removed ~120 lines of dead code (`applyRowLayout`, `gridHostFor`,
  `hostHasText`) left over from the retired grid-host approach.


## 1.7.0 — display_image results now actually render in chat

> DSH only renders an image card for the built-in `read_image` tool; every
> other tool's result (including `display_image`) was shown as plain text, so
> markdown image URLs never became visible images. The client now registers the
> official `tool.call.toolview` slot for `display_image` and renders the
> returned image URLs as real `<img>` elements — lightbox, thumbnail grid and
> hide-all apply to them automatically via the existing MutationObserver.

- fix(client): register `tool.call.toolview` (key `display_image`) so
  display_image results render inline images instead of raw markdown text.
- dep(client): the client entry now injects `slots` and requires `react`
  (both provided by the DSH client runtime).


## 1.6.0 — native-resolution TIFF, copy-path & show-in-folder

> 本地 TIFF 改为默认**原像素无损显示**（纠正了一个把"64MB 大小上限导致的静默 404"
> 误判成"像素太多渲染卡死"的错误）；灯箱新增「复制文件路径」和「在文件夹中显示」。

- fix(host): **`MAX_FILE_SIZE` 64 MB → 512 MB**. The old cap silently 404'd real
  chart exports — a Fluent merged-comparison TIFF is routinely 70–80 MB — and a
  silent 404 is indistinguishable from a missing file. Oversized requests now
  return `413` with a plain-text reason instead of a bare 404.
- feat(host): **TIFF/TIF/PNG/BMP are re-encoded losslessly (PNG) and served at
  native resolution by default.** A real 19200×10800 (207 MP, 78.8 MB) export
  displays promptly at full size — measured pixel-exact (0 altered bytes across
  74.6 M channels). The old path was lossy WebP q92, which measurably damages
  thin lines (mean abs error 1.10/255, max single-channel 166, ~10% pixels
  altered). A 240 MP ceiling remains as a backstop for Chromium's own decode
  limit.
- feat(host): **`/api/image-gallery/reveal`** — "show in folder". Loopback-only,
  path must be an existing file, and `explorer /select,<path>` is spawned as an
  argv entry (never a shell string) so a crafted filename cannot inject a
  command. The browser cannot open a file manager itself, so the client asks the
  host half.
- feat(client): **「⧉ 复制图片文件路径」** in the lightbox toolbar — resolves the
  `abs` path from the image URL and writes it to the clipboard (with a
  `execCommand` fallback). Remote images are politely told there is no local
  path rather than silently doing nothing.
- feat(client): **「📂 在文件夹中显示」** in the lightbox toolbar — calls the
  reveal route. Same polite refusal for non-local images.
- chore: the fidelity finding and the format matrix (11 formats tested) are
  recorded in the plugin dev log, not shipped in the package.
- feat(client): **lightbox toolbar laid out as a 2-column grid** — close (✕) and
  download (⬇) share the top row, side by side; prev/next (‹ ›) sit under them
  and show only for multi-image groups; then copy-path / show-in-folder, then the
  conversation-wide thumbnail/hide switches. The zoom/pad cluster is positioned
  dynamically (`positionZoombar`) just below the toolbar, so it can never
  overlap it no matter how the toolbar's height changes. Prev/next references are
  captured at creation (a `querySelector` re-lookup had silently dropped them,
  reported as "you deleted the prev/next buttons").
- fix(client): **copy-path and show-in-folder give visible feedback** — a
  centered toast appears on every outcome, so a failure ("not a local file",
  clipboard denied) is never silent. The local path is recorded at enhance time
  (`data-dsh-ig-path`) so it survives URL re-signing, and copy falls back to
  `execCommand` when the Clipboard API is unavailable.

## 1.5.0 — conversation-wide image controls, thumbnail grid, jump-to-image

New: a compact popover (next to the composer's access-mode control) that acts on
**every** image block in the conversation at once, plus a host-side tool for
bringing images into the chat. 会话内全局图片控制（可调列数的缩略图网格 / 整块隐藏 /
跳图定位）+ 宿主侧 display_image 工具。

- feat(client): **one compact trigger ("🖼 图片") replaces the row of controls** —
  the four controls (缩略图 / 列数 / 隐藏 / 跳图) live in a fixed-position popover
  that slides out on demand; modelled on the same pattern used by `dsh-model-fold`
  (render hidden → measure → place, `mousedown`-safe, outside-press and Escape
  dismiss). The real controls are *moved* into the panel, not duplicated, so
  there is still exactly one of each.
- feat(client): **conversation-wide thumbnail grid** — one click collapses every
  image block into a CSS grid of small tiles (`object-fit: cover`), captions span
  the full row. Replaces the old per-block pseudo-element buttons.
- feat(client): **configurable columns per row** (1–12) with a small number field
  in the popover; persisted in `localStorage`; invalid input is clamped
  (`99 → 12`, `0 → 1`). Live-applied via `input`/`change`/`blur` and re-read
  right before entering the grid, so typing then immediately clicking the
  switch still uses the new value.
- feat(client): **hide / show whole blocks** — one click hides every image
  (block collapses to a slim strip), another restores it; images return intact
  because all inline styles are tracked and cleared per block.
- feat(client): **jump to the nearest image** — left click steps to the previous
  image, right click to the next; left triple-click jumps to the farthest image
  from the viewport centre, right triple-click to the nearest. Landing block
  flashes briefly. Stepping is relative to the last landed block and stops at
  the ends (it never wraps backwards, which previously read as "wrong direction").
- feat(client): **zoom / pan pad in the lightbox** (`⊖ ⊕ 1×` plus a d-pad, with a
  live percentage readout) — press-and-hold repeats; the wheel, drag, and
  keyboard gestures all still work. Toolbar moved to `top: 84px` so it clears
  the host window's own minimise/close buttons.
- feat(host): **`display_image` tool** — one entry point for showing a picture in
  the conversation: `path` (local file or directory, TIFF/HEIC transcoded),
  `url` (remote link), or `query` (keyword search). Returns ready-to-paste
  Markdown. The local proxy is discovered by TCP probe because the environment's
  `HTTPS_PROXY` pointed at a dead port. This is where the image-display skill's
  "how to get the picture" half now lives — fetching and transcoding are the
  plugin's job, so installing the plugin is enough; nothing has to be injected
  twice. Sources are tried in order (花瓣 → Bing 图片 → 搜狗图片) and each one's
  results are filtered before it counts as a success.
- feat(host): **result filtering** ported from that skill's 选图过滤 rules —
  adverts and shopping copy (`同款`, `接单`, `优惠`, `包邮` …) and other
  celebrities are dropped. If everything looks noisy the raw list is used
  instead, so an unusual query never filters down to nothing.
- feat(host): **`save_to` — download the pictures, not just show them.** Search
  results and `url` links can now be written to a directory (`save_to=<dir>`,
  created if missing). This closes the gap the image-display skill covers with
  its 落盘 branch, and it also fixes a real fragility: Huaban's links carry an
  `auth_key` that expires in roughly half an hour, so a conversation that only
  holds the CDN URL breaks later. Saved images are re-pointed at the plugin's own
  `/images` route, so what the chat shows is the local copy. Filenames keep CJK
  but drop Windows-illegal characters, and the extension is taken from the
  response content-type first, the URL second.
- feat(host): **search results are de-duplicated** — the same picture often
  appears more than once (same CDN object with different signing parameters, or
  the same photo re-hosted). Identity now strips the known signature/expiry
  parameters and adds a size signature, so genuine duplicates collapse while
  different images stay distinct.
- feat(host): **every result reports its real size** — `width`, `height` and
  `bytes`. Sources that publish dimensions (Huaban, Sogou) supply them directly;
  for sources that do not (Bing) they are measured with sharp after download.
  Without this, a 300×300 thumbnail and a 5464×7650 original looked identical in
  the result list.
- privacy: **the tool no longer echoes local paths into the conversation.** The
  `save_to` note used to print the destination folder; that text is visible in
  chat and would publish the local folder layout in any screenshot, so it now
  says "已保存 N/M 张到指定目录" instead. The `path` note additionally warns that
  its `?abs=` link contains a local path. Loopback `127.0.0.1` (proxy probe and
  the local image service) is functional, not identifying, and is the only
  address-shaped string in the package.
- feat(host): **downscaling is the default** — local images come back at
  `w=1600` unless the caller passes `width: 0`. Two independent verification
  runs both had to hand-downscale first (one source photo was 24 MB / 6548×4306
  and would not render at all), and that manual step was the slowest part of the
  flow; folding it into the tool makes the common case one call. The note in the
  result says so, and `width: 0` restores the untouched original.
- feat(host): `/images/?abs=<absolute path>` serves any file on this machine
  (loopback-only), so a local image can be shown in place instead of being
  copied into the gallery root first. The URL carries the file's mtime
  (`&v=<mtimeMs>`), which makes the skill's 缓存铁律 automatic: regenerating an
  image under the same name produces a new URL, so the browser cannot serve the
  stale copy.
- fix(client): **state synchronisation no longer depends on "freshly enhanced"** —
  the conversation is a virtual list; scrolling unmounts and remounts message
  nodes, and a remounted image is already stamped, so the old `if (touched)`
  gate left those blocks without their chosen mode applied.
- fix(client): **images re-adopt after React overwrites `className`** — a
  re-render can wipe our class while keeping the element; the "already handled"
  check now also requires the class, and the observer watches `class` attribute
  changes... *(see 1.5.0 notes: attribute watching was later withdrawn in favour
  of the class-check alone, which covers the same case without extra churn)*.
- fix(client): **per-block clearing instead of document-wide sweeps** — three
  separate bugs came from the same mistake: a global class sweep, a global
  button prune, and a global inline-style clear all ran *inside* the per-block
  loop, so each block undid the previous one's work. Batch operations now only
  touch the current block's subtree. (Symptom: the column count applied only to
  the newest message.)
- fix(client): **grid host selection** — the grid used to be applied to the
  message node, which typically wraps its whole content in a single child, so
  `repeat(4, …)` produced exactly one column. It now descends to the level whose
  direct children are the image wrappers.
- fix(client): **no more observer feedback loops** — every DOM write is guarded
  by a value comparison (writing `textContent` is a childList mutation), the
  observer has a re-entrancy guard, and a circuit breaker stops scanning if it
  ever exceeds 60 scans/second. Verified against a control build that reliably
  reproduced `JavaScript heap out of memory` without them.
- fix(client): **hot-reload instance ownership** — a reloaded module used to
  fight the previous instance's still-live observer, stacking duplicate control
  rows (measured: 51 buttons after 8 re-renders). Each instance now claims a
  unique id, superseded instances `disconnect()` outright, and the new instance
  sweeps stale nodes first.
- chore: tooltip self-report (`构建 / 状态 / 网格 / 块数 / 点按钮次数 …`) so the
  state of the page can be read without opening devtools.


## 1.4.2 — bilingual description and README hero

- **package.json description rewritten as a bilingual value proposition**: leads
  with "对话里的图，值得被认真看 / Images in chat deserve a proper look", then
  lists the capabilities (full-screen lightbox, scroll zoom, drag pan, download,
  prev/next, keyboard and touch controls, non-intrusive to host rendering).
- **README hero section added**: bilingual hook plus the package-name callout
  making clear the npm package is scoped (`@loyalchiiina/dsh-chat-image-lightbox`)
  while the GitHub repo is not — the two names differ, and users searching npm by
  the repo name previously hit a 404. Includes the lightbox screenshot with a
  caption. All existing English and Chinese documentation is unchanged.
## 1.4.1 — fix ghost toolbar residue

- fix(client): **close the lightbox with `display:none` after the fade-out** —
  on Electron/Chromium the `backdrop-filter` toolbar buttons are composited on
  their own layer, which sometimes ignored the parent's `opacity:0`/
  `visibility:hidden` and stayed painted on screen as unclickable ghosts
  (`pointer-events:none` made the ✕ dead; only an app reload cleared them).
  Removing the subtree from the render tree forces the compositor to drop
  the layer, so the residue can no longer survive a close.
- fix(client): purge stale `.dsh-ig-backdrop` orphans left by a previous
  module instance before creating a new one (live patch reload safety), so
  two toolbars can never stack.
- chore: sync the stale `v1.3.0` header comment in `lib/client.js`.

## 1.4.0 — TIFF/HEIC display + nine-grid

- feat(host): **TIFF/HEIC images now display inline** — browsers cannot render
  TIFF in `<img>`, so the server converts them to WebP (quality 92) on the fly
  at the full original resolution via bundled `sharp`; PNG/JPEG/etc. are still
  served untouched (no quality loss)
- feat(host): `?raw=1` param serves the untouched original bytes — the
  lightbox download button uses it, so a TIFF displayed as WebP still
  downloads as the original `.tif` file
- feat(client): **nine-grid for multi-image messages** — a message block with
  ≥2 enhanced images becomes a CSS grid (`display:contents` on wrappers, no
  nodes moved); text paragraphs span the full row above the tiles
- feat(client): download filename keeps the true extension (`.tif`) even when
  the served pixels are WebP
- feat(host): `MAX_FILE_SIZE` raised 20 MB → 64 MB (large chart TIFFs);
  `.tif/.tiff/.heic/.avif` added to the gallery listing and MIME map
- deps: bundled `sharp` so conversion works through the `link:` install

## 1.3.0 — ZCode-style rendering (rewrite of chat enhancement)

Fixes abnormal image display in conversations by adopting the way ZCode
renders chat images: style in place, never restructure the DOM.

- fix(client): **stop physically moving chat `<img>` nodes** into a plugin
  grid container. The old `rebuildGrid` fought DSH's React virtual list and
  caused `removeChild`/`insertBefore` errors, vanished or duplicated images.
  Enhancement is now class-only (`dsh-ig-img`); nodes stay where DSH put them.
- fix(client): lightbox groups are computed **at click time** from the live
  DOM (all enhanced images in the same message container) — no more stale
  group snapshots and no more merging images across different messages.
- fix(client): inline images are **capped, not cropped** — `max-height:
  min(460px, 64vh)` with preserved aspect ratio (the ZCode look), replacing
  the 140px `object-fit: cover` tiles that unreadably cropped charts.
- feat(client): multi-image containers whose children are all images get a
  responsive CSS-grid row via a parent class (`dsh-ig-row`) — CSS only, and
  it degrades gracefully if React re-renders.
- perf(client): removed the 2-second full-document polling and the 600 ms
  collapse debounce (no more flash of full-size images then collapse);
  new images are styled immediately on mutation.
- fix(client): caption element was created but never appended — filenames now
  actually show under the viewer; hidden state CSS added for counter/caption.
- fix(client): `close()` uses `removeAttribute('src')` instead of setting an
  empty `src` (which some browsers treat as a page-URL request).
- fix(client): unloaded images (naturalWidth 0) are enhanced instead of being
  permanently skipped by the size filter; icons inside buttons and lightbox
  internals are excluded.

## 1.2.0

- feat(client): collapse multi-image messages into a fixed 3-column thumbnail
  grid with `?w=600` fast thumbnails (superseded by the 1.3.0 rewrite above —
  the physical DOM moves this version introduced are what 1.3.0 removes)
- feat(client): lightbox opens with the full-resolution original

## 1.1.0

- feat(client): click image to zoom in/out (toggle)
- feat(client): mouse-wheel zoom and drag-to-pan when zoomed
- feat(client): touch swipe left/right to navigate on mobile
- feat(client): show image filename/caption under the viewer
- feat(client): accessible lightbox (`role="dialog"`, `aria-modal`, button `aria-label`s, focus management)
- perf(client): prefetch adjacent images for smoother navigation
- fix(client): sanitize download filename (strip query/illegal chars, derive extension from MIME)
- fix(client): restore lightbox DOM structure lost during refactor
- refactor(client): extract `makeBtn` button factory; normalize line endings to LF
- feat(server): `/api/image-gallery/list` supports `?limit=N`; add `/api/image-gallery/root` endpoint
- docs: expand README with full features, keyboard/mouse table, and HTTP API reference

## 1.0.0

- Initial release: inline chat images with a lightbox overlay — zoom, download (save-as), and prev/next navigation.
