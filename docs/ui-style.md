# 界面规范入口

视觉层级、布局、动效和字体使用统一维护在 [DESIGN.md](../DESIGN.md)。开发时按下表定位实现和验收图。

| 任务 | 实现 | 参考图 |
| --- | --- | --- |
| 登录、导航、账号切换 | [应用](../src/main.tsx) · [布局](../src/layout.css) | [登录](images/login.png) · [手机](images/phone.png) |
| 部门交接、会议、助手回填 | [业务单](../src/Flows.tsx) · [路由](../src/process.ts) | [工作台](images/workspace.png) · [会议](images/meeting.png) · [交付](images/review-result.png) |
| 运行与治理 | [任务详情](../src/RunPanel.tsx) · [配置](../src/Workspace.tsx) | [审批](images/approval.png) · [环境](images/engines.png) · [审计](images/audit.png) |
| 图表与筛选 | [概览](../src/Overview.tsx) · [选择器](../src/Picker.tsx) | [统计](images/analytics.png) |
| 业务验收转办公 | [办公页](../src/Office.tsx) · [样式](../src/office.css) | [截图导览](prototypes/office.html) · [移动端](images/office-home-mobile.png) |

本次复核 1560 × 851 与 390 × 844。工作区文件、预览、修改范围、协作者、版本切换、材料复用和内容清空后的禁用状态通过试用。导览记录真实试用界面，点击导览中的截图不会改变业务数据。企业网络与客户端字库未实测。

PPT 版本页沿用正文区与版本侧栏。只突出有变化的行，仍保留原文和修改后的文本标签。[共享、改写与核对过程](prototypes/office-collaboration.html) · [对比组件](../src/SlideChanges.tsx)

站内评论沿用铃铛、待办和协作栏。已读只表示打开了评论。定向提醒和评论可见范围分别说明。聚焦单页时允许查看全部页，不改变改写范围。

定向回复落在原评论下方。收件箱显示原稿和回复稿版本，核对时正文与讨论并排。只在原作者核对最新回复时显示确认按钮。解决后保留处理人、时间和版本。

### T-013 · 对话与技能

左侧保留工作区导航，独立历史栏随视口收起，窄屏从标题栏查看历史。主区保留底部输入框和技能选择。聊天记录优先显示文档书名，模型答复下可复制原文。将写作步骤的提炼入口限制到有权限的已解决意见。待审与已发布状态有文字标识，审批理由与执行内容分开。参考 DESIGN.md。
