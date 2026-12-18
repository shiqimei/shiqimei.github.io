---
title: "From Formal Proofs to Autonomy at Scale"
title_zh: "从形式化证明到大规模自主 Agent"
date: 2026-12-18
topics: [human-ai-work, engineering, agent-context]
excerpt: "A GPU kernel wrote 56 rows too many. If I put a hundred coding agents to work, how do I tell them which rows they can touch?"
---

<div class="lang-en">

If I put 100 coding agents to work, who reviews their code?

## The extra 56 rows

[TensorLean](https://arxiv.org/pdf/2612.05654) checks GPU kernels using rules proved sound in Lean 4 for a subset of NVIDIA PTX.

<img class="illustration" src="/images/who-reviews-100-agents/ptx.svg" alt="TensorLean checks memory operations in compiled PTX using rules proved sound against a model in Lean 4.">

In DeepGEMM, two experts each get 200 rows. A block wrote 128 with only 72 left. Both experts wrote the same 56 rows.

<img class="illustration" src="/images/who-reviews-100-agents/overlap.svg" alt="One block writes rows 128 through 255. Another writes 200 through 327. The hatched 56 rows get both writes.">

The tests used 4,096 rows. No remainder.

[Aurora DSQL](https://arxiv.org/pdf/2607.13276) used TLA+ and P to check protocols. What about network failures in the running system?

<img class="illustration" src="/images/who-reviews-100-agents/dsql.svg" alt="Aurora DSQL checks protocol models, simulates network failures with turmoil, and injects faults under load.">

## Symbolic AI and formalized knowledge

[Cyc](https://arxiv.org/abs/2308.04445) tried to encode common sense. [Mizar](https://mizar.uwb.edu.pl/) and Lean’s [mathlib](https://leanprover-community.github.io/mathlib4_docs/) give us reusable mathematics.

<img class="illustration" src="/images/who-reviews-100-agents/knowledge-history.svg" alt="Cyc records concepts, rules and exceptions. Mizar and mathlib collect mathematical definitions and machine-checked proofs.">

How many hidden assumptions do you need to reuse my proof?

## Where LLMs and provers fit together

<img class="illustration" src="/images/who-reviews-100-agents/partners.svg" alt="An agent proposes conjectures, interprets requests and explores proof ideas. Lean runs tactics, checks proofs and reports the remaining goals.">

An agent tries a lemma. Lean reports the remaining goals. After ten false starts, the [kernel](https://lean-lang.org/doc/reference/latest/ValidatingProofs/) checks the final proof.

<img class="illustration" src="/images/who-reviews-100-agents/proof-loop.svg" alt="The agent sends a proof attempt, receives outstanding goals, and tries again until the kernel can check the proof under the stated assumptions.">

Who picked the statement to prove?

## Formal specifications

A formal specification lets me write down what counts as correct once, then swap implementations.

### From coding agents to autonomy at scale

Suppose my 100 agents write 100,000 lines a day. I still have 24 hours.

<img class="illustration" src="/images/who-reviews-100-agents/review.svg" alt="Agents keep sending changes to a lone reviewer. The stack on the desk has grown taller than the reviewer.">

<img class="illustration" src="/images/who-reviews-100-agents/bottleneck.svg" alt="The bottleneck moves from writing code to editing it, reviewing it, then defining correctness and automating the checks.">

**I’d maintain the specification and let agents maintain the code and proofs.**

<img class="illustration" src="/images/who-reviews-100-agents/layers.svg" alt="A person describes the intent. An agent resolves ambiguities, then supplies an implementation and a proof against the agreed specification.">

### Designing for agents from day one

Give an unfinished function a spec. Agents can already work on independent proof goals.

<img class="illustration" src="/images/who-reviews-100-agents/principles.svg" alt="Make specs first-class, keep unfinished work shareable, expose compiler queries, separate permissions, and prove that optimizations preserve the required behavior.">

Here’s the compiler interface I’d want.

<img class="illustration" src="/images/who-reviews-100-agents/interface.svg" alt="Six proposed compiler calls expose goals, context, theorems, implementation trials, equivalence checks and dependencies.">

Requiring `M % 128 == 0` also makes our bug disappear. But I used to be allowed to pass 200. **Changing a spec or adding an axiom needs separate permission.**

<img class="illustration" src="/images/who-reviews-100-agents/compiler.svg" alt="A spec compiler looks for conflicts, gaps and impossible constraints. A human revises the candidate before agents implement the reviewed specification.">

## Formalizing and refining a requirement

I want a spec compiler to ask questions before anyone writes code.

<img class="illustration" src="/images/who-reviews-100-agents/boundaries.svg" alt="People review intent. Proofs check implementations. Compilation and runtime checks address what actually executes.">

I call this layer FormSpec. To extend a Lean proof to a binary, I’d also need evidence that compilation preserves behavior.

<img class="illustration" src="/images/who-reviews-100-agents/architecture.svg" alt="In the proposed toolchain, an agent produces a spec, code and proof. A kernel checks the proof and a verified compiler produces a binary with a certificate.">

<img class="illustration" src="/images/who-reviews-100-agents/runtime.svg" alt="Future work includes runtime checks and explicit models of the OS, database and network.">

“Put this series of posts in order.” What could go wrong?

<img class="illustration" src="/images/who-reviews-100-agents/questions.svg" alt="Two posts cannot each precede the other. A tie may need a rule. Three required posts cannot fit in two single-post slots.">

I published three parts of The New Engine on the same day. Compare the [home page](/) with the Next links from [Part I](/posts/end-of-human-bandwidth).

<img class="illustration" src="/images/who-reviews-100-agents/reading-order.svg" alt="Both orders pass a date-only check for the three posts. Only 1, 2, 3 also passes a part-number check.">

Start with oldest first. Break ties by part number. Every order still allowed satisfies the original rule. That’s **refinement**.

<img class="illustration" src="/images/who-reviews-100-agents/calculus.svg" alt="Formalize intent, refine the abstract spec zero or more times, and implement the resulting spec. The smaller set of allowed behaviors stays inside the larger one.">

A specification calculus tracks what changed and what survived. Searching for counterexamples alone can’t certify completeness.

## Natural language runs on shared meaning

**We need shared meanings and a way to invent new ones together.**

<img class="illustration" src="/images/who-reviews-100-agents/meaning.svg" alt="We draw on shared knowledge, use ideas before defining them, and describe things we can't yet explain, like scrolling that feels sticky.">

“Three apples left.” You buy a bag on your way home. Where did I ask you to?

<img class="illustration" src="/images/who-reviews-100-agents/semantics.svg" alt="The symbols and syntax of Count(Apple) = 3 give a count. Context tells us whether to reorder. Grounding connects Apple to the world.">

I’d give FormSpec three rules.

1. Keep natural language out of the kernel.
2. Give unfinished concepts a formal identity.
3. Make uncertainty explicit, shareable and refinable.

<img class="illustration" src="/images/who-reviews-100-agents/uncertainty.svg" alt="Give the undecided tie breaker a name and type. Agents can exchange candidate orders and narrow the choices later.">

For any `tieBreak`, the dates still run in order.

## The symbol grounding problem

How many apples are on the table?

<img class="illustration" src="/images/who-reviews-100-agents/apples.svg" alt="An agent sees one whole apple and two halves and considers three different answers.">

<img class="illustration" src="/images/who-reviews-100-agents/grounding.svg" alt="A packer has one intact apple, a baker has two apples' worth of fruit, and a robot needs three pickups.">

Connecting `Apple` to what a camera sees is the [symbol grounding problem](https://arxiv.org/abs/cs/9906002). The task determines the unit.

### Can two agents skip natural language?

Yes, given shared definitions and assumptions. A content hash can identify the agreed spec.

<img class="illustration" src="/images/who-reviews-100-agents/shared-spec.svg" alt="Agents use a shared formal core, logic, types and explicit world models to refer to the same content-addressed specifications.">

Here’s a sorting request in Lean 4.

```lean
def SortSpec (input out : List Nat) : Prop :=
  out.Pairwise (· ≤ ·) ∧ out.Perm input
```

<img class="illustration" src="/images/who-reviews-100-agents/sort.svg" alt="The empty list is sorted. Only the second output also returns both ones and the three.">

An empty list is sorted. `Perm` makes the agent give me back both ones. [Check the Lean proofs](/public/code/WhoReviews.lean) for sorting and refinement.

## What agents share

Two agents can draw on overlapping world knowledge to interpret a request.

<img class="illustration" src="/images/who-reviews-100-agents/worlds.svg" alt="Agents draw on the overlap of their world models to understand each other. FormSpec carries the explicit agreement.">

I’m experimenting with FKR, a Formal Knowledge Registry. I install a Lean package to reuse someone else’s theorem.

<img class="illustration" src="/images/who-reviews-100-agents/packages.svg" alt="Ledger proves that a successful debit conserves the balance. Checkout applies the theorem twice to prove that two successful debits stay within budget.">

A retry charges me twice, still within budget. What counts as “the same order”?

<img class="illustration" src="/images/who-reviews-100-agents/knowledge-stack.svg" alt="Shared world knowledge supports understanding, a formal library supplies reusable definitions and proofs, and FormSpec carries intent, negotiation and evidence.">

**Implicit knowledge helps us understand, reason, generate and negotiate. A proof needs its premises made explicit.**

## Where I want this to go

<img class="illustration" src="/images/who-reviews-100-agents/goals.svg" alt="People define correctness, agents exchange checkable specifications, and automated verification supports many autonomous agents working together.">

I want to review the rule once and let all 100 agents check every change against it.

</div>

<div class="lang-zh">

如果我同时带 100 个 Coding Agent，谁来验收它们写的代码？

## 从多写的 56 行说起

最近看到 [TensorLean](https://arxiv.org/pdf/2612.05654) 用 Lean 4 为部分 PTX 指令建模，证明检查规则可靠，再拿它去查 GPU 程序。

<img class="illustration" src="/images/who-reviews-100-agents/ptx.svg" alt="TensorLean 根据 PTX 指令的内存读写语义，用在 Lean 4 中证明过的规则检查 GPU 程序。">

DeepGEMM 里，两个专家各占 200 行。第一个还剩 72 行，线程块却写了 128 行。多出的 56 行，隔壁也在写。

<img class="illustration" src="/images/who-reviews-100-agents/overlap.svg" alt="两个线程块分别写第 128 到 255 行和第 200 到 327 行，斜线标出的 56 行发生了写冲突。">

上游测试用了 4096 行，刚好整除。

再看 [AWS Aurora DSQL](https://arxiv.org/pdf/2607.13276)。用 TLA+ 和 P 检查完协议模型，真跑起来，网络出故障怎么办？

<img class="illustration" src="/images/who-reviews-100-agents/dsql.svg" alt="Aurora DSQL 在设计阶段检查协议模型，用 turmoil 模拟网络故障，也在有负载的集群上做故障注入。">

## 形式化知识与符号主义

符号主义 AI 的老项目 [Cyc](https://arxiv.org/abs/2308.04445) 试着写下常识。[Mizar](https://mizar.uwb.edu.pl/) 和 Lean 的 [mathlib](https://leanprover-community.github.io/mathlib4_docs/) 积累了可以复用的数学证明。

<img class="illustration" src="/images/who-reviews-100-agents/knowledge-history.svg" alt="Cyc 表达常识中的概念、规则和例外，Mizar 和 mathlib 把数学知识组织成可复用、可检查的定义和定理。">

把我眼里的常识写成你能拿来证明新结论的形式化知识，得补多少前提？

## LLM 和证明系统互为补充

<img class="illustration" src="/images/who-reviews-100-agents/partners.svg" alt="从猜想、自然语言理解、寻找证明到判断证明和大规模试错，Agent 擅长提出候选，Lean 擅长精确检查和反馈。">

Agent 猜引理，Lean 报告还差哪几步。思路可以换十次，最后的证明交给 [Lean 内核](https://lean-lang.org/doc/reference/latest/ValidatingProofs/)检查。

<img class="illustration" src="/images/who-reviews-100-agents/proof-loop.svg" alt="Agent 把候选证明交给 Lean，拿回剩余目标继续尝试，最终由内核在给定的定义与公理下检查证明。">

要证哪句话，谁来定？

## 形式化规格

把「什么叫做对」单独写成代码，就是形式化规格（Formal Specification）。实现随时可以换。

### 从 Coding Agent 到大规模自主 Agent

假设 100 个 Agent 一天写十万行代码，我的一天还是 24 小时。

<img class="illustration" src="/images/who-reviews-100-agents/review.svg" alt="一群 Agent 接连交来代码改动，只有一个人审核，桌上的改动已经摞得比人还高。">

<img class="illustration" src="/images/who-reviews-100-agents/bottleneck.svg" alt="瓶颈从人写代码的速度，移到理解和修改、审核和验证，最后移到定义正确性并自动验证。">

**我想让人维护规格，Agent 维护实现和证明。**

<img class="illustration" src="/images/who-reviews-100-agents/layers.svg" alt="人用自然语言表达意图，Agent 翻译并澄清歧义，以确认过的形式化规格为准，生成可替换的实现并证明它满足规格。">

### 如果从第一天就为 Agent 设计

函数只有规格也能进项目。证明没写完，互不依赖的目标已经可以分工。

<img class="illustration" src="/images/who-reviews-100-agents/principles.svg" alt="五条设计原则包括规格独立存在、允许未完成的中间状态、提供结构化接口、分开修改权限，以及优化时证明语义保持。">

这是我想给 Agent 的编译器接口。

<img class="illustration" src="/images/who-reviews-100-agents/interface.svg" alt="设想中的编译器接口允许 Agent 获取证明目标和上下文、搜索定理、尝试实现、检查等价性和查询依赖图。">

加上 `M % 128 == 0`，那 56 行的问题也消失了。可我原来能传 200 啊。**改实现、改规格、加公理，权限得分开。**

<img class="illustration" src="/images/who-reviews-100-agents/compiler.svg" alt="规格编译器把自然语言变成候选规格，检查一致性、覆盖性和可实现性，交人修正和确认，再交给 Agent 实现。">

## 需求形式化与精化

写代码之前，我希望规格编译器先回来问我几个问题。

<img class="illustration" src="/images/who-reviews-100-agents/boundaries.svg" alt="人审核规格是否符合意图，用形式化证明检查实现，再用可信编译和运行时验证检查实际执行。">

我把规格这一层叫 FormSpec。在我设想的工具链里，要把 Lean 的保证带到二进制，还得证明编译保持语义。

<img class="illustration" src="/images/who-reviews-100-agents/architecture.svg" alt="设想中，人给出意图，Agent 提交 FormSpec、实现和证明，内核检查证明，经验证的编译器产出程序和证书。">

<img class="illustration" src="/images/who-reviews-100-agents/runtime.svg" alt="后续还需要运行时验证，以及对操作系统、数据库和网络行为的明确建模。">

就拿这个博客试试。「把这个系列的文章按顺序排好。」

<img class="illustration" src="/images/who-reviews-100-agents/questions.svg" alt="两篇互相要求优先是冲突，同日文章谁在前是可能的遗漏，三篇不能删却只给两个位置则无法实现。">

第二个问题是真的。《新引擎》前三篇同日发布。[首页](/zh/)上的顺序，和从[第一篇](/posts/end-of-human-bandwidth)点「下一篇」的顺序不同。

<img class="illustration" src="/images/who-reviews-100-agents/reading-order.svg" alt="同日发布的三篇文章，两种排法都满足日期规则，只有一二三也满足篇号规则。">

先按日期升序，再加一条「同日按篇号排」。新版允许的排法，旧版都允许。这就是**精化**。

<img class="illustration" src="/images/who-reviews-100-agents/calculus.svg" alt="意图先形式化为抽象规格，经过零次或多次精化得到具体规格，再实现并附上证明。绿色集合中的行为仍在蓝色集合内。">

规格演算要说清每一步保留了什么。找不到反例，还不足以证明需求完整。

## 自然语言依赖共享语义

**人真正离不开的是共享的语义，以及一起建立新语义的能力。**

<img class="illustration" src="/images/who-reviews-100-agents/meaning.svg" alt="自然语言复用共享知识，让人先用还没成形的概念，也能描述尚未理解的现象，比如滑动有点黏。">

我说「还剩三个苹果」，你顺路买了一袋回来。我哪句话让你买了？

<img class="illustration" src="/images/who-reviews-100-agents/semantics.svg" alt="从符号、语法、语义、语用到接地，Count(Apple) = 3 表示数量，但是否要补货、什么算苹果还需要上下文。">

我希望 FormSpec 允许需求一开始就不明确。

1. 形式化内核不依赖自然语言。
2. 未完整定义的概念也能有形式化身份。
3. 语义不确定性可以显式表达、交换和精化。

<img class="illustration" src="/images/who-reviews-100-agents/uncertainty.svg" alt="在同日排序规则尚未选定时，先给 tieBreak 一个名字和类型，Agent 可以传递候选顺序，确定规则后再缩小选择。">

同日怎么排还没定，已经可以证明，任意 `tieBreak` 都不会打乱日期顺序。

## 符号接地问题

桌上有几个苹果？

<img class="illustration" src="/images/who-reviews-100-agents/apples.svg" alt="桌上有一个完整苹果和两个半个苹果，机器人在想应该回答一、二还是三。">

<img class="illustration" src="/images/who-reviews-100-agents/grounding.svg" alt="按能装进礼盒的整果算是一个，做派有两个苹果的量，机械臂一次拿一块要抓三次。">

`Apple` 怎么和镜头里的实物对上？这是[符号接地问题](https://arxiv.org/abs/cs/9906002)。认出来以后，按什么单位数，还得看任务。

### 两个 Agent 可以不用自然语言吗

共享定义和假设之后，可以用内容哈希指向同一份规格。

<img class="illustration" src="/images/who-reviews-100-agents/shared-spec.svg" alt="共享的形式化内核连接逻辑、类型和显式的世界模型，Agent 通过内容寻址复用同一份规格。">

给自然数列表排序，发这段 Lean 4 就够了。

```lean
def SortSpec (input out : List Nat) : Prop :=
  out.Pairwise (· ≤ ·) ∧ out.Perm input
```

<img class="illustration" src="/images/who-reviews-100-agents/sort.svg" alt="输出空列表也满足有序。加上排列条件后，输入 3、1、1 时，两个 1 都得保留。">

空列表也有序。加上 `Perm`，两个 1 都得还给我。[下载 Lean 文件](/public/code/WhoReviews.lean)检查排序和精化证明。

## Agent 之间共享什么

两个 Agent 各有自己的世界模型，靠重叠的常识理解彼此。

<img class="illustration" src="/images/who-reviews-100-agents/worlds.svg" alt="两个 Agent 的世界模型有重叠。它们借共享知识理解任务，用 FormSpec 传递这次明确约定的部分。">

我在试做 FKR（Formal Knowledge Registry）。像用 npm 一样，装一个 Lean 包，就能引用别人的定理。

<img class="illustration" src="/images/who-reviews-100-agents/packages.svg" alt="Ledger 证明成功扣款后余额加扣款额等于原余额。Checkout 引用两次这个定理，证明两次成功扣款的总额不超过预算。">

同一笔订单超时重试，扣了两次，预算够，证明照样过。要防重扣，得定义「同一笔」。

<img class="illustration" src="/images/who-reviews-100-agents/knowledge-stack.svg" alt="世界知识帮助理解。可复用的定义、定理和规格提供共同的形式语义。FormSpec 在上面表达意图和约束，协商、精化并交换证据。">

**隐式知识可以参与理解、推理、生成和协商。形式化证明依赖的前提，必须显式化，才能获得相应的证明保证。**

## 最终目标

<img class="illustration" src="/images/who-reviews-100-agents/goals.svg" alt="人通过规格和精化定义正确性，Agent 通过规格通信并交换证据，自动验证支撑更多自主 Agent 协作。">

我希望自己只用审一次规则，100 个 Agent 每次改完代码，都能拿这份规则重新验证。

</div>
