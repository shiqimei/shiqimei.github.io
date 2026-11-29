---
title: "Agents Don't Need a New OS. They Need Demand."
date: 2026-11-29
excerpt: "I asked my agent how it would design an agent-native OS. Five rounds later we had dropped the kernel, the distro and the new OS entirely, and landed on the real bottleneck: agents only move when a human pushes them, and human demand is finite."
ogImage: "/images/agents-need-demand-not-a-new-os/social-card.png"
---

<div class="lang-en">

## The Question

I filed a question in the [Fennec](https://github.com/runta-dev/fennec) queue and let an agent pick it up: *does an agent need a full operating system, or should we build up from the simplest possible OS? If you were an agent, how would you design an agent-native OS?*

What followed was five rounds of argument. Each time the agent gave a reasonable answer, I pushed on the part that felt wrong. This post is that conversation, cleaned up. The conclusion is not where either of us started.

## Round 1: Keep the Whole Computer

The agent's first answer: don't write a new kernel, and don't strip the userland.

An agent's capability is the set of existing tools it can call: git, compilers, package managers, vendor CLIs, a browser. Those tools are written for Linux and macOS. Removing them doesn't make the agent safer, it makes it weaker. What should be minimized is **authority**, not tools.

So the base is Linux in a microVM (Firecracker-class): fast boot, strong isolation, millisecond snapshots. On top of that go the primitives a traditional OS never had:

- **Snapshot, fork, rollback.** Try risky things in a branch, merge if they work. The computer becomes transactional.
- **Capability credentials.** Short-lived, narrow, revocable, issued from a separate trust domain, upgraded on demand.
- **An exit gate for irreversible actions.** Push, send, pay, delete all go through one gateway; high-impact ones are approved on the user's phone.
- **An effect log.** What changed, what was called, what it cost, without reading the transcript.
- **Memory, event-driven wakeup, multi-machine routing**, and a human channel made of queues, questions, approvals and previews rather than a screen.

Reasonable. But not what I was asking.

## Round 2: The Agent's Own Host Can Be Tiny

What I meant: if this OS exists only so the agent can control *other* worker machines, the OS the agent itself runs on can be extremely light.

The agent agreed, with one condition: split the control plane from the execution plane completely.

<img src="../images/agents-need-demand-not-a-new-os/control-execution-split.svg" alt="A thin agent host routing tool calls to full-OS workers" style="width:100%;max-width:700px;margin:1.5rem 0;">

Inference happens remotely, so the agent host is just an event loop: an append-only session log, a model client, a tool router, a registry of workers by capability, wake-on-event scheduling, approval policy, memory. One static binary. No shell, no compiler, never runs untrusted code.

Workers are full operating systems, disposable and snapshotable, exposing a handful of "syscalls": exec, file read/write/patch, snapshot/fork/restore, port forward, upload/download.

The payoff: an agent stops being a VM and becomes a coroutine. Idle agents cost almost nothing. Injected code can only run on a worker. A Mac with Xcode is just another worker.

The cost: every grep and every edit now crosses the network, so you keep a default worker next to the host and batch operations. And the host is still not trusted. Code doesn't run there, but the model still reads text that can steer it, so the credential issuer stays outside.

## Round 3: Don't Build a New OS

Then the obvious objection. Every agent that matters today (Claude Code, Codex and the rest) ships as a Unix binary. It expects Node or Python, a POSIX filesystem, processes and sockets. Building a new OS means either rebuilding Linux as a compatibility layer, or forcing every agent to be rewritten. Cost exceeds benefit.

The agent agreed and corrected itself: "light" should mean **a minimal Linux image**, not a new kernel or distribution. A distroless or Alpine image, the agent binary running unmodified, inside a microVM or container. The kernel and distro save tens of megabytes and a few hundred milliseconds; a single model call takes seconds.

To route work to workers without modifying the agent, there are three options: run the agent on the worker (what Fennec does now), wrap specific commands with MCP tools or SSH (how Fennec sends Xcode steps to a Mac), or mount the worker's filesystem. Rewriting the agent so every tool call is remote is the most expensive path and not worth it. A separate control plane only pays off at scale, when most agents spend most of their time waiting.

## Round 4: Then Why Did Mobile Get iOS and Android?

If agents don't need a new OS, why did the mobile internet get one?

It didn't, not at the kernel. iOS runs XNU/Darwin, the same kernel as macOS. Android runs Linux. What mobile rebuilt was everything above the kernel: the app model and sandbox, per-app permissions, background suspension for battery, touch UI frameworks, the app store, push notifications.

That layer had to be rebuilt because everything around it changed. The hardware changed: battery, touch, small screens, sensors, flaky networks. The users changed: from people who knew computers to everyone. And old desktop apps had to be rewritten anyway, so compatibility was worth almost nothing. Windows Mobile and Symbian carried the desktop over and lost.

Agents are the opposite case. The hardware is still a server. The agent's fingers are text and a shell, and Unix was designed for exactly that: text in, text out, composed with pipes. Existing CLIs fit agents naturally. On a phone, old software was useless. For an agent, old software *is* the capability. In that sense Unix was agent-native all along.

The mobile lesson still applies: leave the kernel, rebuild the layer above.

| Mobile rebuilt | The agent equivalent |
|---|---|
| Per-app permission prompts | Short-lived capability credentials per agent or task |
| Background suspend and wake | Sleep while waiting, resume on events |
| App store | Distribution and review of skills and MCP servers |
| Push notifications | Approvals and questions pushed to the phone |
| App sandbox | A snapshotable, disposable microVM per agent |

And the place where interaction actually changed is between the human and the agent, not between the agent and the machine. **Mobile rebuilt how people use computers. The agent era has to rebuild how people use agents. How agents use computers, Unix already answered.**

## Round 5: How Do People Use Agents?

The agent's answer: people move from operating tools to delegating, closer to running a team. Execution gets cheap, so the bottleneck moves to the two ends: saying clearly what you want, and confirming it was done right. Delegate tasks instead of chatting, review evidence instead of transcripts, grant autonomy gradually, correct once and have it remembered.

I disagreed. That was the bottleneck six months or a year ago. ADEs (agent development environments like Orca, Herdr, Fennec and T3Code) made dispatch asynchronous and largely solved it.

**The bottleneck now is that human demand is finite.** Today's agent is a donkey at a millstone: one lash, one turn; another lash, another turn. The moment the human stops, the agent stops moving the work forward. Human demand is limited, and so is human output.

Someone will point to Ralph loops and goal-driven agents that run for hours. They have two problems. First, the goal has to be defined extremely clearly, which means it still comes from a human with a well-specified need. Second, over a long run, the goal drifts.

## Demand Is Not Finite. The Pipe Is.

Here is where we ended up.

Latent demand is not actually scarce. User feedback, crash logs, sliding metrics, CI failures, dependency updates, competitors shipping, rot in the codebase: all of it is real demand. What is scarce is the human's bandwidth to *notice, think it through and write it down*. Every task today passes through that one narrow pipe.

<img src="../images/agents-need-demand-not-a-new-os/demand-sources.svg" alt="From human-whipped agents to signal-driven agents" style="width:100%;max-width:700px;margin:1.5rem 0;">

So the fix is not getting humans to produce more demand. It is connecting agents directly to where demand comes from, and moving the human from **writing** demand to **picking** it:

- An agent turns signals into proposals continuously. The human approves, rejects, or adds a sentence. Picking is an order of magnitude cheaper than writing, and fits on a phone.
- Every rejection carries a reason and becomes memory: taste. Over time the proposals fit better and fewer need rejecting.
- The human keeps two things: **direction** and **veto**.

Both problems with goal loops get the same treatment:

1. **The goal must be precise.** Replace one precise goal with a stable *charter* plus a stream of external signals. The charter only says who this is for, what matters and what we won't do. It doesn't need to be precise, because the signals decide what to do next.
2. **Long runs drift.** Drift happens when a long loop only sees its own context and judges itself. So don't run one long loop. Run many short tasks, each re-anchored to the charter. Every proposal must cite the real signal that triggered it; no signal, no proposal. Judge success by external outcomes and by how much the human adopts, not by the agent saying "done".

The failure mode to guard against is the donkey walking in circles on its own: busywork, task-count inflation, polishing things nobody cares about. Measure outcomes and adoption rate only, and when adoption drops, automatically dial proactivity down. (I wrote about the ownership side of this in [Onboard Agents as Your Teammates](/posts/onboard-agents-as-teammates).)

## What This Means for Fennec

Fennec already has most of the pieces: channel intake from Discord and feedback, a queue, a knowledge base, and a phone. The missing ones are small:

- A **Proposed** state in the queue, with one-tap approve and reject.
- An **owner agent** per project that holds the charter, watches the demand sources (feedback channels, crashes, CI, complaints in threads), files proposals with their signal and expected value attached, and writes every rejection reason back into knowledge.

**Agents don't need a new OS. Unix already gave them hands. What they need is a source of demand that doesn't stop when the human does.**

</div>

<div class="lang-zh">

## 一个问题

我在 [Fennec](https://github.com/runta-dev/fennec) 的 queue 里提了一个问题，让 agent 来接：*agent 需要完整的操作系统吗，还是从最简单的 OS 开始 build？如果你是 agent，你会怎么设计一个 agent 原生的 OS？*

接下来是五轮争论。agent 每次给出一个说得通的回答，我就去戳其中让我觉得不对的地方。这篇文章就是那段对话的整理。最后的结论和我们俩的起点都不一样。

## 第一轮：保留整台计算机

agent 的第一个回答：不要重写内核，也不要裁剪 userland。

agent 的能力就是它能调用的现有工具：git、编译器、包管理器、各家 CLI、浏览器。这些工具都是为 Linux 和 macOS 写的。把它们删掉不会让 agent 更安全，只会让它更弱。要最小化的是**权限**，不是工具。

所以底座是跑在 microVM（Firecracker 一类）里的 Linux：启动快、隔离强、能做毫秒级快照。在这之上，加上传统 OS 从来没有的原语：

- **快照、分支、回滚**：有风险的事在分支里试，成功了再合并。计算机变成事务化的。
- **能力凭证**：短期、窄权限、可吊销，从独立的信任域签发，按需升级。
- **不可逆动作的出口**：push、发消息、付款、删除都经过同一个网关，影响大的在用户手机上审批。
- **effect log**：改了什么、调了什么、花了多少，不用读 transcript。
- **记忆、事件唤醒、多机路由**，以及由 queue、提问、审批和预览组成的人机通道，而不是一块屏幕。

说得通，但不是我想问的。

## 第二轮：agent 自己的宿主可以很小

我的意思是：既然这个 OS 只是为了让 agent 控制**其他** worker 机器，那运行 agent 本身的 OS 可以非常轻量。

agent 同意，但有一个前提：把控制面和执行面彻底分开。

<img src="../images/agents-need-demand-not-a-new-os/control-execution-split.svg" alt="轻量的 agent 宿主把工具调用路由到完整 OS 的 worker" style="width:100%;max-width:700px;margin:1.5rem 0;">

推理在远端，所以 agent 宿主只是一个事件循环：一条追加写的 session 日志、模型客户端、工具路由、按能力登记的 worker 注册表、事件唤醒调度、审批策略、记忆。一个静态二进制，没有 shell，没有编译器，从不执行不可信代码。

worker 是完整的操作系统，可快照、可丢弃，只暴露几个“系统调用”：exec、文件读写和 patch、snapshot/fork/restore、端口转发、上传下载。

收益：agent 不再是一台 VM，而是一个协程，空闲的 agent 几乎不花钱；被注入的代码只能在 worker 上跑；一台装了 Xcode 的 Mac 也只是另一个 worker。

代价：每次 grep、每次编辑都要跨网络，所以要在宿主旁边放一个默认 worker，并把操作批量化。另外宿主仍然不完全可信：代码不在这里跑，但模型照样会被它读到的文本左右，所以凭证签发器仍然放在外面。

## 第三轮：不要造新 OS

然后是显而易见的反驳：今天真正有用的 agent（Claude Code、Codex 等）都以 Unix 二进制分发，依赖 Node 或 Python、POSIX 文件系统、进程和 socket。造一个新 OS，要么重造一个 Linux 当兼容层，要么逼所有 agent 改写。成本大于收益。

agent 同意并修正了自己：“轻量”应该是**一个极简的 Linux 镜像**，而不是新内核或新发行版。distroless 或 Alpine 镜像，agent 二进制原样运行，跑在 microVM 或容器里。换内核和发行版能省几十 MB 内存和几百毫秒，而一次模型调用就要好几秒。

不改 agent 也能把活派给 worker，有三种做法：agent 直接跑在 worker 上（Fennec 现在的做法）；用 MCP 工具或 SSH 包装特定命令（Fennec 就是这样把 Xcode 步骤送到 Mac 的）；或者把 worker 的文件系统挂载过来。改写 agent 让所有工具调用都远程执行，是代价最高的路，不值得。单独的控制面只有在规模很大、大多数 agent 大多数时间都在等待时才划算。

## 第四轮：那移动互联网为什么造了 iOS 和 Android？

如果 agent 不需要新 OS，为什么移动互联网来的时候，大家重新造了一套？

其实没有，至少内核没有。iOS 跑的是 XNU/Darwin，和 macOS 同一个内核；Android 跑的是 Linux。移动时代重造的是内核之上的一切：应用模型和沙箱、按应用授权、为省电做的后台挂起、触屏 UI 框架、应用商店、推送通知。

那一层必须重造，是因为它周围的一切都变了。硬件变了：电池、触屏、小屏幕、传感器、时断时续的网络。用户变了：从懂电脑的人变成所有人。旧的桌面应用反正要重写，兼容几乎没有价值。把桌面照搬过去的 Windows Mobile 和 Symbian 都输了。

agent 正好相反。硬件还是服务器。agent 的“手指”是文本和 shell，而 Unix 正是为此设计的：文本进、文本出、用管道组合。现有 CLI 天然适合 agent。在手机上，旧软件没用；对 agent 来说，旧软件**就是**能力。从这个意义上说，Unix 本来就是 agent 原生的。

移动时代的经验依然适用：内核不动，重造上层。

| 移动时代重造的 | agent 的对应物 |
|---|---|
| 按应用授权的弹窗 | 按 agent 或任务签发的短期能力凭证 |
| 后台挂起和唤醒 | 等待时休眠，事件到了再恢复 |
| 应用商店 | skills 和 MCP server 的分发与审核 |
| 推送通知 | 把审批和提问推到手机上 |
| 应用沙箱 | 每个 agent 一台可快照、可丢弃的 microVM |

而真正改变交互方式的，是人和 agent 之间，不是 agent 和机器之间。**移动时代重造的是“人怎么用计算机”，agent 时代要重造的是“人怎么用 agent”。至于 agent 怎么用计算机，Unix 已经回答了。**

## 第五轮：人怎么用 agent？

agent 的回答：人从操作工具变成委托，更像带一个团队。执行变便宜了，瓶颈就移到两头：说清楚要什么，确认做对了。派任务而不是聊天，看证据而不是 transcript，逐步放权，纠正一次就记住。

我不同意。说清楚要什么、确认做对了，这是半年前甚至一年前的瓶颈。ADE（agent 开发环境，比如 Orca、Herdr、Fennec、T3Code）通过把任务派发变成异步的，基本解决了它。

**现在的瓶颈是人的需求是有限的。** 现在的 agent 就像拉磨的驴：打一鞭子走一圈，再打一鞭子再走一圈。只要人停下来，agent 就不会实质地推进这件事。人的需求有限，产能也有限。

有人会说，不是有 Ralph loop、goal 这类驱动 agent 长期执行的范式吗？它们有两个问题：第一，goal 需要定义得特别清楚，也就是说人类的需求必须定义得特别清楚；第二，goal 在长时间运行时会跑偏。

## 需求并不有限，有限的是管道

我们最后落在这里。

潜在需求其实并不稀缺。用户反馈、崩溃日志、下滑的指标、CI 失败、依赖更新、竞品发布、代码库里的腐化，都是真实的需求。稀缺的是人**发现、想清楚、写下来**的带宽。今天每一个任务都要挤过这根细管子。

<img src="../images/agents-need-demand-not-a-new-os/demand-sources.svg" alt="从被人鞭策的 agent 到由信号驱动的 agent" style="width:100%;max-width:700px;margin:1.5rem 0;">

所以解法不是让人产出更多需求，而是让 agent 直接接上需求的源头，把人从**写**需求变成**挑**需求：

- agent 持续把信号变成提案，人只需要批准、否决或补一句。挑比写便宜一个数量级，手机上就能完成。
- 每次否决都附一句理由，沉淀成记忆，也就是品味。时间久了，提案越来越合意，需要否决的越来越少。
- 人保留两样东西：**方向**和**否决权**。

goal 循环的两个问题，用同一个办法处理：

1. **goal 必须精确。** 把一个精确的 goal 换成一份稳定的**章程**加上源源不断的外部信号。章程只写为谁做、什么重要、什么不做，不需要精确，因为下一步做什么由信号决定。
2. **跑久了会偏。** 跑偏是因为长循环只看得到自己的上下文，还自己评价自己。所以不要跑一个长循环，而是跑大量短任务，每个都重新对齐章程。每个提案必须引用触发它的真实信号，没有信号就不提。成败看外部结果和人的采纳率，不看 agent 自己说“完成了”。

要防的反面是驴自己转圈：忙碌工作、刷任务数、打磨没人在乎的东西。只按结果和采纳率衡量，采纳率下降时自动调低主动程度。（关于 agent 拥有一块职责范围，我之前在 [Onboard Agents as Your Teammates](/posts/onboard-agents-as-teammates) 里写过。）

## 对 Fennec 意味着什么

Fennec 已经有了大部分零件：来自 Discord 和反馈渠道的 channel intake、queue、知识库，还有手机。缺的部分很小：

- queue 里的 **Proposed** 状态，一键批准或否决。
- 每个项目一个 **owner agent**：持有章程，盯着需求源头（反馈渠道、崩溃、CI、threads 里的抱怨），提交附带信号来源和预期收益的提案，并把每条否决理由写回知识库。

**agent 不需要新的 OS。Unix 已经给了它们手。它们需要的是一个不会因为人停下来就停下来的需求来源。**

</div>
