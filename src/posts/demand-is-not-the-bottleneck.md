---
title: "Demand Isn't Scarce. Saying It Is."
date: 2026-11-29
excerpt: "Agents today are a donkey at a millstone: one lash, one lap. It looks like human demand is the limit. It isn't. Demand is everywhere. What's scarce is the human bandwidth to say it."
ogImage: "/images/demand-is-not-the-bottleneck/social-card.png"
---

<div class="lang-en">

## The bottleneck moved

Six months ago, maybe a year ago, two things made agents hard to use: saying clearly what you want, and checking that it was done right.

That part is mostly solved now. ADEs like Orca, Herdr, Fennec and T3Code made dispatch async. You send a task off, go do something else, come back and look at the result. You still specify and you still review, but neither one blocks you anymore.

So where are we stuck now?

## A donkey at a millstone

Today's agent is a donkey at a millstone. One lash, one lap. Another lash, another lap.

The moment the human stops, the agent stops actually pushing the work forward. You sleep, it stops. You're in a meeting, it stops. You run out of ideas for what to ask next, it stops too.

So it looks like the bottleneck is this: human demand is limited, and so is human output.

<img class="illustration" src="../images/demand-is-not-the-bottleneck/donkey-millstone.svg" alt="Left: a person lashes a donkey and it walks one lap around the millstone. Right: the person falls asleep and the donkey stands still.">

## Is demand really limited?

I thought so at first. Look closer, though, and demand is everywhere:

- user feedback, complaints in Discord
- crash logs and error reports
- metrics going down
- CI going red
- dependencies that need upgrading
- the feature a competitor just shipped
- the rot piling up in the codebase

All of that is real demand. The problem is that before any of it becomes a task for an agent, it has to go through one person: they have to see it, think it through and write it down.

So what's limited isn't demand. It's **the human bandwidth to say demand out loud**. Every task has to squeeze through that one narrow pipe.

<img class="illustration" src="../images/demand-is-not-the-bottleneck/narrow-pipe.svg" alt="Feedback, crashes, falling metrics, failed CI and outdated packages all pour into a funnel whose neck is one person. Only a trickle reaches the agents, and they sit idle.">

## What about Ralph loops and goals?

Someone will ask: don't we already have Ralph loops and goals, ways to keep an agent running for hours?

They have two problems.

First, the goal has to be defined very clearly. Where does a clear goal come from? From a human, who still has to put the need into words. Same pipe.

Second, a goal drifts over a long run. Inside one long loop the agent only sees its own context and grades its own work, and the longer it runs, the further it gets from what you actually wanted.

## Let agents go get the demand

So the fix isn't getting humans to say more. It's going around the pipe: connect agents straight to where demand comes from.

The human moves from **writing** demand to **picking** it. The agent watches the signals and keeps making proposals. The human just approves, rejects, or adds a sentence.

What does that buy you?

First, picking is far cheaper than writing. Writing a task means thinking through the whole story. Picking one takes a glance, a swipe on your phone.

Second, the work doesn't stop when you do. While you sleep, proposals queue up. When you wake up, five minutes of picking keeps the agents busy all day.

Third, every rejection comes with one line of why, and those lines add up to taste. Over time the proposals fit better and you reject fewer.

In the end the human keeps two things: direction and veto.

<img class="illustration" src="../images/demand-is-not-the-bottleneck/human-picks.svg" alt="An owner agent holding a charter reads the signals and hands proposal cards to a person holding a phone. Approved cards go to worker agents. Rejected cards and their reasons go into a notebook of taste.">

## How to keep it from drifting

Both goal problems get the same fix:

- Don't write one precise goal. Write a charter: who this is for, what matters, what we won't do. It doesn't need to be precise. The signals decide what happens next.
- Don't run one long loop. Run lots of short tasks, and check each one against the charter when it's done.
- Every proposal has to cite the real signal that triggered it: which piece of feedback, which crash, which metric. No signal, no proposal.
- Judge results by what happens outside and by how much the human accepts, not by the agent saying "done".

## Watch for the donkey walking in circles

Once agents are proactive, the biggest risk is busywork: padding the task count, polishing things nobody cares about.

So only look at outcomes and acceptance rate. When acceptance drops, turn the agent's proactivity down automatically.

## What this means for Fennec

Fennec already has most of the parts: intake from Discord and feedback channels, the queue, the knowledge base, the phone app. Two things are missing:

- a "Proposed" state in the queue, with one-tap approve and reject;
- an owner agent per project that holds the charter, watches feedback, crashes, CI and complaints in threads, files proposals into the queue with their signal attached, and writes every rejection reason back into knowledge.

Agents don't lack ability. What they lack is knowing what to do next without someone holding the whip.

<p class="post-note"><em>This post came out of a question I asked my agent: does an agent need a new operating system? We talked it through and found that Unix already answers how agents use computers. The part that's actually stuck is how humans hand demand to agents.</em></p>

</div>

<div class="lang-zh">

## 瓶颈换地方了

半年前，甚至一年前，用 agent 最难的是两件事：说清楚要什么，确认它做对了。

现在这个问题基本解决了。Orca、Herdr、Fennec、T3Code 这类 ADE 把任务派发变成了异步的：派出去，去忙别的，回来看结果。说清楚和验收还是要人做，但已经不卡人了。

那现在卡在哪？

## 拉磨的驴

现在的 agent 就和拉磨的驴一样。打一鞭子，走一圈；再打一鞭子，再走一圈。

只要人停下来，agent 就不会真的推进这件事。人睡觉，它停；人开会，它停；人想不出下一个需求，它也停。

所以看起来，瓶颈是人的需求有限，人的产能也有限。

<img class="illustration" src="../images/demand-is-not-the-bottleneck/donkey-millstone.svg" alt="左：人挥一鞭子，驴绕着磨盘走一圈。右：人睡着了，驴就站着不动。">

## 需求真的有限吗？

我一开始也是这么想的。但仔细看一下，需求其实到处都是：

- 用户反馈，Discord 里的抱怨
- 崩溃日志、报错
- 往下掉的指标
- 挂掉的 CI
- 该升级的依赖
- 竞品刚发的功能
- 代码里越堆越多的坏味道

这些全都是真实的需求。问题是，它们要变成 agent 的任务，必须先经过一个人：看到它，想清楚，写下来。

所以有限的不是需求，是**人“说出需求”的带宽**。所有任务都要挤过这一根细管子。

<img class="illustration" src="../images/demand-is-not-the-bottleneck/narrow-pipe.svg" alt="反馈、崩溃、下滑的指标、失败的 CI、过期的依赖都涌进一个漏斗，漏斗的细颈是一个人，只有一点点流到 agent 那里，agent 们闲着。">

## 那 ralph loop 和 goal 呢？

有人会问：不是已经有 ralph loop、goal 这种驱动 agent 长期执行的范式了吗？

这个有两个问题。

首先，goal 要定义得特别清楚。清楚的 goal 从哪来？还是来自人，还是要人把需求说清楚。管子还是那根管子。

其次，goal 跑久了会跑偏。一个长循环里，agent 只看得到自己的上下文，自己给自己打分，跑得越久，离你真正想要的越远。

## 让 agent 自己去接需求

所以解法不是让人说出更多需求，而是绕开这根管子：让 agent 直接接上需求的源头。

人从“写需求”变成“挑需求”。agent 盯着这些信号，不停地提案；人只需要批准、否决，或者补一句。

这样的好处是？

第一，挑比写便宜太多了。写一个需求要把前因后果想清楚；挑一个只要看一眼，手机上划一下就行。

第二，人停下来，事情不停。人睡觉的时候，提案在排队；人醒了，花五分钟挑一遍，agent 又能跑一整天。

第三，每次否决附一句理由，就会沉淀成品味。时间长了，agent 提的越来越对胃口，要否的越来越少。

人最后只保留两样东西：方向和否决权。

<img class="illustration" src="../images/demand-is-not-the-bottleneck/human-picks.svg" alt="拿着章程的 owner agent 读取信号，把提案卡片递给拿着手机的人。批准的卡片交给干活的 agent，否决的卡片连同理由记进品味笔记本。">

## 怎么不跑偏

goal 的两个问题，用同一个办法解决：

- 不写一个精确的 goal，写一份章程：为谁做、什么重要、什么不做。章程不用很精确，具体做什么交给信号决定。
- 不跑一个长循环，跑很多短任务，每个做完都对一遍章程。
- 每个提案必须引用触发它的真实信号：哪条反馈、哪个崩溃、哪个指标。没有信号，就不提。
- 成败看外部结果和人的采纳率，不看 agent 自己说“做完了”。

## 要防驴自己转圈

agent 主动起来以后，最大的风险是瞎忙：刷任务数，改没人在乎的东西。

所以只看结果和采纳率。采纳率掉下来，就自动调低它的主动程度。

## 在 Fennec 里怎么做

Fennec 已经有大部分零件了：Discord 和反馈渠道接入、queue、知识库、手机端。还差两样：

- queue 里加一个“待批准”状态，一键批准或否决；
- 每个项目一个 owner agent：拿着章程，盯着反馈、崩溃、CI 和 thread 里的抱怨，往 queue 里提案，每条附上信号来源；否决理由自动写回知识库。

agent 不缺能力，缺的是不用人挥鞭子，也知道下一步该干什么。

<p class="post-note"><em>这篇是从我问 agent 的一个问题聊出来的：agent 需要一个新的操作系统吗？聊到最后发现，agent 怎么用电脑，Unix 已经回答得很好了；真正卡住的是人怎么把需求交给 agent。</em></p>

</div>
