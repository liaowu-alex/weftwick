[![English](https://img.shields.io/badge/English-444655?style=flat-square)](README.md) [![简体中文](https://img.shields.io/badge/简体中文-5544DA?style=flat-square)](README.zh-CN.md)

# <img src="https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/public/mark.svg" width="32" alt=""> Weftwick 织台

![Node.js](https://img.shields.io/badge/Node.js-24%2B-336443?style=flat-square) ![React](https://img.shields.io/badge/React-19-28516B?style=flat-square) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-174764?style=flat-square&logo=sqlite) ![Hermes Agent](https://img.shields.io/badge/Hermes_Agent-5544DA?style=flat-square)

**从一场企业微信会议到跨部门验收，再把一次改稿沉淀成其他部门能用的技能。**

织台是可以部署在公司内网的企业智能体工作台。市场部能查到需求出自哪句会议纪要，技术部能写清交接条件，算法中心能逐条解释模型错在哪，发起人可以据此验收或退回。员工用浏览器协作，模型和工具统一在服务器上运行。

[本机启动](#本机启动) · [从会议到验收](#从会议到验收) · [从一页改稿到共享技能](#从一页改稿到共享技能) · [配置模型和智能体](#配置模型和智能体) · [设计规范](DESIGN.md)

![两次交付的分流结果从 10/12 变为 12/12，下方列出改判的询盘和提示词差异](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/evaluation-diff.png)

*前一版把两条本该交给销售的采购询盘转给了人工复核。最后一版找回了这两条，同时把供应商推销留在人工队列。调提示词和复测用的是同一组 12 条虚构样本，生产效果还要用独立数据验证。*

## 本机启动

准备 **Node.js 24 或以上版本** 和 npm。没有模型和 API Key 也可以先试业务流转、手工写稿、批注、版本对比和文件导出。

```sh
git clone https://github.com/liaowu-alex/weftwick.git
cd weftwick
npm ci
npm run dev
```

打开 [127.0.0.1:4280](http://127.0.0.1:4280/)。首次启动会在项目根目录生成 **`.local/accounts.txt`**，每行前两项是账号和随机密码。请妥善保管。要看两个人同时协作，可以用两个独立的浏览器配置文件，也可以从左下角退出后切换账号。

| 试用账号 | 部门或角色 | 可以从这里开始 |
| --- | --- | --- |
| `member` · 林溪 | 市场部 | 导入企微会议，或新建 PPT |
| `dev` · 吴越 | 技术部 | 接收需求，修改同事共享的文件 |
| `algorithm` · 顾予安 | 算法中心 | 检查模型错例，复用已发布的技能 |
| `reviewer` · 许然 | 审批员 | 查看和审批他人提交的技能 |
| `admin` | 管理员 | 配置成员、工具和权限 |

下图来自一次完整试用。新工作区不会预置这次试用的 PPT、技能和聊天记录，可以按下面的步骤从头体验。

![协作工作台按事项列出优先级、经办人、当前部门和办理进度](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/team-inbox.png)

## 从会议到验收

上周，海外官网收到 120 条询盘，其中 34 条等到第二天才分给销售。市场部想把意图明确的采购询盘自动交给销售。碰到一句「我们销售再生包装材料，希望与你们合作」，模型得先弄清楚一件事。**对方是来买货的，还是来卖货的？**

1. **林溪整理会议决定。** 用 `member` 打开「协作工作台 → 导入企微会议 → 使用虚构样例」，也可以导入[这份会议 JSON](docs/examples/wecom-marketing.json)。选「手动撰写」，或[配置模型](#配置模型和智能体)后点「生成产品需求文档」。点击引用编号核对原话，确认后交给技术部。
2. **吴越把要求拆成可以验收的条件。** 用 `dev` 打开待办，点「智能拆解需求」。采购意向评分达到 0.85 时进入销售队列，0.84 或超时转人工，同一询盘重试也只建一条任务。核对拆解，再交给算法中心。
3. **顾予安逐条检查模型判断。** 用 `algorithm` 打开「海外官网询盘自动分派 → 开始模型评测」。逐条查看英文询盘、预期去向、模型理由和错例。旁边的四项分流规则用模拟响应单独回放。核对报告后交回市场部。
4. **林溪决定是否通过。** 用 `member` 查看报告。若漏判采购需求，写明理由并退回。算法中心可以编辑智能体建议的提示词，重新评测。两版对比同时列出已修正、仍有差异和新增误判。报告交回后由市场部决定是否归档。

![企微会议纪要与需求文档并排展示，点击引用编号定位原话](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/prd-source.png)

这次复测中，一版提示词找回了两条采购询盘，却把供应商推销也派给了销售。下一版补充买卖方向的判断条件，再检查原来的两条采购询盘和供应商那条。下图可看到最终分派和四项规则的回放结果。

![最终评测报告，包括 EN-04 供应商推销样本和四项分流规则](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/evaluation-final.png)

[企微导入格式](docs/wecom.md) · [技术部交接步骤](docs/acceptance/tech-plan.md) · [逐轮评测记录](docs/acceptance/evaluation.md)

<details>
<summary>查看其他部门的流程和工具</summary>

七条流程覆盖产品需求、市场活动、费用报销、外部合同、员工合同、技术故障和模型评测。八种本机规则工具可以处理订单对账、投放分析、票据查重等任务。审批员能从运行记录回看决策。通用评测工具按填写的指标计算版本差异，逐条运行模型的 12 条英文询盘评测则适用于上面的采购场景。

![技术部交接说明和右侧流转记录](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/team-handoff.png)

</details>

## 从一页改稿到共享技能

试评刚结束，汇报里却写了「可以上线」。林溪希望吴越改第三页，把**试评结果、部门分工、上线前还缺的证据**分开写。确认这次修改之后，还可以把这个写法留给其他部门。

1. 林溪用 `member` 进入「AI 办公 → PPT → 手动编写」，每页用 `## 标题` 开头，写三页并保存。到「协作 → 管理协作者」给吴越编辑权。选中第三页，选择「提醒吴越」后再发评论，这样吴越可以直接在这条意见下回复。
2. 吴越用 `dev` 点右上角铃铛，打开原页。手动修改或点「按这条意见改写」，核对只改了第三页，保存新版本，再回到原评论下回复林溪。
3. 林溪打开「对比改动」，检查其他页是否保留原文，确认后点「标记为已解决」。吴越会收到确认提醒。页面可见时每 20 秒检查一次新消息。
4. 在已解决的意见下点「提炼为技能」。把项目名称、人员和具体数字删掉，保留通用步骤，提交审核。由另一位审批员或管理员在「审批中心 → 技能审核」退回修改或批准发布。

![林溪确认第三页的修改，正文并列显示两个版本，右侧保留意见和回复](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/resolved-slide.png)

<details>
<summary>审批员具体审核哪些内容？</summary>

![审批员核对技能的适用场景、通用步骤和填写的审核意见](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/skill-review.png)

可以对照[示例 SKILL.md](docs/examples/release-retrospective/SKILL.md)检查。没有给出的验收阈值写「待确认」，试评结果和生产效果分开写。示例文件供阅读，应用实际加载的是工作区数据库中经审核的版本。

</details>

再用 `algorithm` 进入「AI 对话 → 技能库」，选中审核通过的版本，新建对话。换一个项目，试着输入这段话。

> 商品检索排序试评共 50 条，46 条符合预期。算法中心负责复测剩下的 4 条长尾查询，技术部负责验证超时时是否回退到原排序。请写一页试评复盘。

![算法中心在新对话中选用上线前评测复盘 V1，整理另一组检索结果](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/skill-reuse.png)

其他部门拿到的是审核过的写作步骤。原 PPT 继续按原权限共享，每个人的[历史会话](docs/images/hermes-history.png)独立保存。使用技能不会触发模型训练。

办公区也可以编写文档、报告、策划和工作表，比较版本，导出可编辑的 PPTX、DOCX 或 XLSX。多人保存时会核对版本，防止旧稿覆盖新稿。

[协作改稿步骤](docs/acceptance/F-012.md) · [技能提炼与审核](docs/acceptance/F-013.md)

## 配置模型和智能体

| 使用场景 | 服务器需要准备什么 |
| --- | --- |
| 登录、业务流转、规则工具、版本记录和导出 | Node.js 和 SQLite，前端使用 React 和 TypeScript |
| 起草、技术拆解、询盘评测、文档改写 | 在 `127.0.0.1:11434` 运行 Ollama，启动后执行 `ollama pull qwen3:4b` |
| 个人对话、历史追问、技能提炼 | 在同一模型基础上安装 [Hermes Agent Python SDK](docs/hermes-local.md)。本次验证使用 macOS arm64 应用内的 1.0.6 版。其他兼容安装目录可在启动前设置 `WEFTWICK_HERMES_PAYLOAD` |
| 试用工作区的可选远程任务 | 另行部署 [Hermes HA 或 OpenCode Service](docs/engines.md)，每一轮都需他人审批。内网模式禁用两个远程网关 |

```sh
npm test
# 可选。安装 Hermes、启动 Ollama 并准备好模型后验证真实对话
WEFTWICK_HERMES_SMOKE=1 node --test tests/hermes-local.test.mjs
```

`npm run dev` 会构建一次并启动服务，改完代码要重新运行。应用从进程环境读取变量，字段见[示例配置](.env.example)。

## 公司内网试用前

本机试用实例只供本机访问。公司试用请按[内网部署指南](docs/intranet.md)准备独立数据目录、管理员和 HTTPS 入口，接入真实数据前核对身份管理、备份、网络限制和访问权限。当前为单进程 SQLite 版本。企微材料由有权限的员工手工导入，BMS 单号只作关联查询。业务验收归档不会触发上线或付款。

优先使用已安装的 MiSans，缺少时回退到系统字体。仓库不包含字库、模型权重、Hermes 安装包或本地试用记录。

[接口文档](docs/api.md) · [技术架构](docs/tech-spec.md) · [产品需求](docs/PRD.md) · [测试记录](docs/acceptance/results.md) · [集成计划](docs/integration-plan.md) · [第三方许可](public/licenses/)
