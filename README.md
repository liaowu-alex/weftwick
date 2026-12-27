[![English](https://img.shields.io/badge/English-5544DA?style=flat-square)](README.md) [![简体中文](https://img.shields.io/badge/简体中文-444655?style=flat-square)](README.zh-CN.md)

# <img src="https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/public/mark.svg" width="32" alt=""> Weftwick

![Node.js](https://img.shields.io/badge/Node.js-24%2B-336443?style=flat-square) ![React](https://img.shields.io/badge/React-19-28516B?style=flat-square) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-174764?style=flat-square&logo=sqlite) ![Hermes Agent](https://img.shields.io/badge/Hermes_Agent-5544DA?style=flat-square)

**Turn a meeting into a requirement, follow it through testing, and reuse what the team learned.**

Weftwick is a self-hosted AI workspace for companies. Marketing can check a requirement against the original meeting notes, Engineering can attach a handoff, and the team that asked for the change can inspect failed cases before signing off. Employees work in a browser. The server runs the tools and stores the records.

[Quick start](#quick-start) · [Walk through a handoff](#from-meeting-to-sign-off) · [Publish a skill](#from-one-slide-to-a-shared-skill) · [Server setup](#running-the-ai-features) · [Design](DESIGN.md)

![The same request before and after a prompt revision, with two corrected cases and a line-by-line comparison](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/evaluation-diff.png)

*Two genuine buying inquiries were routed to manual review. The final run corrected both and kept a supplier pitch out of the sales queue. These are 12 fictional test cases reused during tuning. A perfect rerun tells us those cases passed, and leaves production performance open.*

## Quick start

Use **Node.js 24 or later** and npm. You can try the workspace, edit files, review comments and export documents without a model or API key.

```sh
git clone https://github.com/liaowu-alex/weftwick.git
cd weftwick
npm ci
npm run dev
```

Open [127.0.0.1:4280](http://127.0.0.1:4280/). The first local start creates **`.local/accounts.txt`** with a random password for each trial account. The first two fields on each line are the username and password. Keep this file private. Use separate browser profiles to see two people working at once, or sign out before switching accounts.

| Sign in as | Team | First thing to try |
| --- | --- | --- |
| `member` · 林溪 | Marketing | Import the sample meeting or start a presentation |
| `dev` · 吴越 | Engineering | Open the assigned request or a shared file |
| `algorithm` · 顾予安 | Algorithm team | Inspect evaluation cases or use a published skill |
| `reviewer` · 许然 | Review | Review a colleague’s proposed skill |
| `admin` | Administration | Manage members, tools and permissions |

The UI and detailed engineering notes are in Simplified Chinese. The screenshots follow a completed trial. A new workspace starts without that presentation, skill or conversation history. The steps below recreate them.

![The work queue groups requests by owner, department, priority and progress](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/team-inbox.png)

## From meeting to sign-off

Last week, 34 of 120 overseas inquiries waited until the next day for a sales assignment. The team agrees to route clear purchase requests automatically. One question changes the design. **When a supplier writes “we sell recycled packaging”, who is buying from whom?**

1. **Capture the decision.** As `member`, open **协作工作台 → 导入企微会议 → 使用虚构样例** or upload the [sample meeting](docs/examples/wecom-marketing.json). Choose **手动撰写** to draft by hand or [enable local inference](#running-the-ai-features) for **生成产品需求文档**. Check the numbered citations against the transcript before sending the request to Engineering.
2. **Make the rule testable.** As `dev`, open the assigned request and select **智能拆解需求**. Review the plan before forwarding it. A score of 0.85 goes to Sales, 0.84 or a timeout goes to manual review, and a retried inquiry ID must create just one task.
3. **Inspect the mistakes.** As `algorithm`, open **海外官网询盘自动分派 → 开始模型评测**. Inspect the English text, expected route and model reasoning for each mismatch. Four routing checks run separately with simulated responses. Review the report before returning it to Marketing.
4. **Decide what counts as fixed.** As `member`, accept the report or send the misses back with a reason. The algorithm team can edit the proposed prompt, rerun the cases and compare versions. Check new errors as well as fixes. Marketing makes the final decision.

![The requirements draft and the numbered meeting lines that support it](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/prd-source.png)

In the trial, an intermediate revision recovered both missed buyers but also sent a supplier to Sales. The next revision clarified the direction of the purchase. The final report below shows all 12 routes and the separate rule checks. Try a fresh holdout set before making a release decision.

![Final local evaluation, including the supplier case EN-04 and four independent routing checks](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/evaluation-final.png)

[Meeting formats](docs/wecom.md) · [Engineering handoff](docs/acceptance/tech-plan.md) · [Evaluation notes](docs/acceptance/evaluation.md)

<details>
<summary>Other workflows and tools</summary>

The seven routes cover product requests, marketing campaigns, expense claims, external contracts, employment contracts, incidents and model evaluation. Eight local rule-based tools handle tasks including order reconciliation, budget analysis and duplicate receipt checks. A reviewer can trace decisions in the run history. The metric calculator compares numbers supplied by the user. Live inference for the 12 inquiries is specific to the procurement example.

![Engineering notes and the sequence of departments that handled the request](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/team-handoff.png)

</details>

## From one slide to a shared skill

A slide says “ready to launch” after a small trial. Marketing asks Engineering to separate **what passed**, **who checks what** and **what still needs evidence**. That review can become a writing method for another department.

1. As `member`, open **AI 办公 → PPT → 手动编写**. Start each of three slides with a `##` heading. Save the file, grant 吴越 edit access through **协作 → 管理协作者**, then comment on slide 3 with **提醒吴越** selected. This creates a thread he can reply to.
2. As `dev`, follow the bell notification. Edit only slide 3 by hand or use **按这条意见改写**, check the preview, save a new version and reply under the original comment.
3. As `member`, open **对比改动**, check that the other slides stayed intact and choose **标记为已解决**. 吴越 gets a confirmation in his inbox. The visible page checks for updates every 20 seconds.
4. Select **提炼为技能** on the resolved thread. Remove project names, figures and personal details, then submit the method. A different reviewer or administrator can return it for edits or approve it through **审批中心 → 技能审核**.

![A resolved slide comment beside the previous and revised versions of slide 3](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/resolved-slide.png)

<details>
<summary>What does a reviewer approve?</summary>

![A reviewer reads the proposed steps and records a decision](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/skill-review.png)

Compare the draft with the [example SKILL.md](docs/examples/release-retrospective/SKILL.md). It tells the writer to leave missing thresholds unconfirmed and keep sample results separate from production claims. This file documents the example. The app loads the version approved in its own database.

</details>

As `algorithm`, open **AI 对话 → 技能库**, choose the approved version and start a new chat. Try this input from a different project.

> We tested 50 product searches. 46 ranked as expected. The algorithm team will retest the other four. Engineering will verify that timeouts return the original ranking. Write a one-slide review in Chinese.

![The algorithm team reuses the approved writing steps on a product search trial](https://cdn.jsdelivr.net/gh/liaowu-alex/weftwick@f1f154a3ac0a26539405ab36446d7222fcff0d2a/docs/images/skill-reuse.png)

Only the reviewed instructions are shared. The original deck keeps its access list and each employee’s [conversation history](docs/images/hermes-history.png) stays separate. Reusing a skill does not train the model.

The editor also supports documents, reports, plans and spreadsheets. Save revisions, compare changes and export editable PPTX, DOCX or XLSX files. Concurrent saves are checked against the latest version.

[Document collaboration](docs/acceptance/F-012.md) · [Skill review and reuse](docs/acceptance/F-013.md)

## Running the AI features

| Capability | What runs on the server |
| --- | --- |
| Sign-in, workflows, rules, version history and exports | Node.js and SQLite. React and TypeScript provide the browser UI. |
| Drafting, task breakdown, inquiry evaluation and assisted edits | Ollama at `127.0.0.1:11434` with `qwen3:4b`. With Ollama running, use `ollama pull qwen3:4b`. |
| Personal chat, follow-ups and skill extraction | The [Hermes Agent Python SDK](docs/hermes-local.md) plus the same local model. Tested with the macOS arm64 app bundle, version 1.0.6. Set `WEFTWICK_HERMES_PAYLOAD` before startup for another compatible installation. |
| Optional remote tasks in a trial workspace | [Hermes HA or OpenCode Service](docs/engines.md) via separately deployed gateways. Each turn requires approval from another person. Intranet mode disables both gateways. |

```sh
npm test
# Optional end-to-end check with a configured Hermes installation and Ollama
WEFTWICK_HERMES_SMOKE=1 node --test tests/hermes-local.test.mjs
```

`npm run dev` builds once and starts the server. Restart it after code changes. Settings come from the process environment. [The example file](.env.example) lists the variables.

## Before a company pilot

Keep the trial on loopback. Follow the [intranet guide](docs/intranet.md) to create a separate data directory and administrator behind HTTPS. Plan identity management, backups, network restrictions and access reviews before using company data. The current pilot uses one application process and SQLite. WeCom notes are imported manually, BMS IDs are references, and approving a report does not deploy software or trigger payments.

The repository uses installed MiSans with a system font fallback. The font binary, model weights, SDK and local trial records are excluded.

[API](docs/api.md) · [Architecture](docs/tech-spec.md) · [Requirements](docs/PRD.md) · [Test report](docs/acceptance/results.md) · [Integration plan](docs/integration-plan.md) · [Third-party notices](public/licenses/)
