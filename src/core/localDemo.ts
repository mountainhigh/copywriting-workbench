import type {
  ContentPlatformMode,
  EnterpriseSkillId,
} from '../types/workbench';

const moments = `### 朋友圈主文 A
【本地演示】先把真实的工作切片写清楚，读者才知道这段经验和自己有什么关系。

### 朋友圈主文 B
【本地演示】我把一周的零散笔记重新分了类。下次写复盘时，终于知道该从哪一段开始。

### 朋友圈主文 C
【本地演示】你复盘时最容易漏掉哪一步？我通常先问团队，当时还有哪些信息没拿到。

### 评论区神补刀
欢迎分享你平时怎么记录项目复盘。

### 配图建议
拍一张移除姓名、联系方式和项目编号后的复盘白板。`;

const article = `### 公众号备选标题
1. 从工作切片开始写一篇复盘
2. 三个问题，让复盘对下一次决策有用
3. 把做过的事，整理成说得清的经验

### 公众号正文
【本地演示】复盘可以从一张白纸开始。先列出当时掌握的信息，再记下做了什么决定，最后补上结果和下一次准备改变的做法。把事实和事后判断分开，过几周回看时更容易判断哪些经验还能用。`;

const video = `### 视频号视觉与标签
【本地演示】封面：复盘先问这三个问题。标签：项目管理、工作复盘。

### 视频号60秒分镜表
| 时间 | 画面 | 口播要点 |
| --- | --- | --- |
| 开场 | 手写三个问题 | 当时知道什么？ |
| 正文 | 一页脱敏的项目笔记 | 做了什么，结果如何？ |
| 结尾 | 标出下一步行动 | 下一次要改变什么？ |

### 纯净口播逐字稿
当你下次做复盘，试试问三个问题。当时我们知道什么？这次做了什么决定，结果怎么样？如果下次再遇到同样的情况，我们会调整哪一步？`;

export function demoCopy(platform: ContentPlatformMode): string {
  return {
    ALL_IN_ONE: [moments, article, video].join('\n\n'),
    MOMENTS: moments,
    ARTICLE: article,
    VIDEO: video,
  }[platform];
}

export function demoSkill(skill: EnterpriseSkillId): string {
  const examples = {
    MEETING_ACTION:
      '### 本地演示 · 会议待办\n- 决策：先确认项目目标和资源。\n- 行动：负责人会后补充排期。\n- 待核实：明确交付日期和验收标准。',
    CONTRACT_AUDIT:
      '### 本地演示 · 合同初审\n- 高风险：使用双方可衡量的验收条款。\n- 待核实：确认付款条件和变更流程。\n- 沟通示例：建议附上双方认可的验收清单。',
    PROPOSAL_ADVISOR:
      '### 本地演示 · 客户提案\n- 开场：了解当前流程里最费时的一步。\n- 方案：从单个场景试点，约定效果指标。\n- 异议：先明确数据处理方式，再讨论扩展。',
  };
  return examples[skill];
}
