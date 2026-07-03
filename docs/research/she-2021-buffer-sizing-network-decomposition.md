Omega 102 (2021) 102382

Contents lists available at ScienceDirect

Omega

journal homepage: www.elsevier.com/locate/omega

Buffer  sizing  in  critical  chain  project  management  by  network
decomposition

(cid:2)

Bingling She a , Bo Chen a , ∗, Nicholas G. Hall b
a
Warwick Business School, University of Warwick, Coventry CV4 7AL, UK
b
Fisher College of Business, The Ohio State University, Columbus, OH 43210, USA

a r t i c l e

i n f o

a b s t r a c t

Article history:
Received 5 August 2020
Accepted 2 December 2020
Available online 4 December 2020

Keywords:
Project management
Critical chain
Buffer sizing
Network decomposition
Simulation study

Project management organizes about 30% of the world’s economy. Many recent projects apply critical
chain project management (CCPM) methodology, which requires the design of project and feeding buffers.
Accurate sizing of these buffers is essential, because too small buffers result in emergency procedures to
prevent late delivery, whereas too large buffers result in uncompetitive bids and lost contracts. Previous
buffer sizing research, focused predominantly on the critical chain, typically results in excessive buffers,
and in critical chains being challenged by feeding buffers during planning. This work also performs in-
consistently, for example in makespan estimation, at execution. We propose a new procedure for buffer
sizing based on network decomposition, which offers logical advantages over previous ones. First, the size
of a feeding buffer is determined from all associated noncritical chains. Second, the project buffer incor-
porates safety margins outside the critical chain by comparing feeding chains with their parallel critical
counterparts. Computational testing on a case study of a real project and extensive simulated data shows
that our procedure delivers much greater accuracy in estimating project makespan, and smaller feeding
buffers. Furthermore, the resulting critical chain is never challenged. Additional beneﬁts include delayed
expenditure, and reductions in work-in-process, rework, and multitasking.

© 2020 Elsevier Ltd. All rights reserved.

1. Introduction

Approximately 30% of global economic activity is organized us-
ing project management, implying an annual value of about $27
trillion [16,52] . Applications have expanded from construction and
engineering,  to  information  technology,  R&D,  software  develop-
ment,  and  new  product  and  service  development  [12] .  However,
due  to  a  lack  of  effective  project  planning  or  execution,  many
projects  are  delivered  late  or  even  cancelled  before  completion.
The resulting costs are billions of dollars per year [22] . A widely
used response is critical chain project management, or CCPM 1 [11] .
The development of CCPM is viewed by some experts as an im-
portant breakthrough in the history of project management [13] .
The planning and execution principles of CCPM have resulted in
signiﬁcant improvement in the performance of numerous projects.
Nonetheless, a central unsolved problem within CCPM is the sizing
of buffers, which is the focus of our work.

(cid:2)

Area: Production Management, Scheduling and Logistics. This manuscript was

processed by Associate Editor Singh.

∗ Corresponding author.

E-mail address: b.chen@warwick.ac.uk (B. Chen).
A summary of acronyms is provided in Appendix A

1

The buffer sizing problem arises as follows. In CCPM we develop
a deterministic baseline schedule, i.e., identifying the critical chain
as the set of tasks that determines the project makespan consid-
ering both precedence and resource dependencies, which is then
protected by three types of buffers from project uncertainties and
resource  bottlenecks  [32,38] .  A  single  project  buffer  is  placed  at
the end of the critical chain to protect the completion time of the
project. Multiple feeding buffers are added to the end of noncrit-
ical chains to prevent them from becoming critical. Multiple re-
source buffers, which do not consume time, act as alerts for re-
source  availability  on  the  critical  chain.  The  project  and  feeding
buffers are time buffers which need to be carefully sized since they
may signiﬁcantly impact the planned project schedule. The origi-
nal work on CCPM [11] does not include a statistically rigorous or
empirically robust formula for sizing these time buffers. The subse-
quent literature introduces more complicated formulas, but perfor-
mance remains inconsistent. We propose a new approach based on
decomposition of the project network. This enables us to codeter-
mine the feeding buffers and the project buffer more accurately. A
real company buffer sizing problem is introduced in Example 1 and
Appendix D .

Accurate buffer sizing is essential to the economic success of
project companies. Buffers that are too small result in replanning

https://doi.org/10.1016/j.omega.2020.102382
0305-0483/© 2020 Elsevier Ltd. All rights reserved.

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

and expensive emergency procedures to avoid late delivery of the
project. However, buffers that are too large result in uncompeti-
tive bidding for projects and loss of potentially valuable contracts
[12] . Despite the availability of numerous methods proposed in the
literature, issues remain. Previous buffer sizing research, focused
predominantly on the critical chain, typically results in excessive
buffers and the problems discussed above. Further, this research
lacks detailed analysis of the interactions between critical and non-
critical  chains  and  between  project  and  feeding  buffers.  Hence,
the critical chain tends to be challenged by the insertion of feed-
ing  buffers  during  planning,  which  creates  confusion,  reschedul-
ing, and the use of expensive emergency procedures. Additionally,
CCPM lacks a well-deﬁned procedure for complex networks where
a given task may have both predecessors and successors from sev-
eral chains [33] .

Our  work  is  apparently  the  ﬁrst  to  approach  buffer  sizing
through  analytical  decomposition  of  the  project  network,  which
enables detailed comparisons between critical and noncritical parts
of the network, and guarantees the accuracy and mutual compat-
ibility of the project and feeding buffers. Our work makes the fol-
lowing contributions.

• We decompose the project network to analyze the interactions
of project network structure and buffers, and provide a well-
deﬁned buffer sizing procedure that is implementable for any
project network whose structure is known ex ante.

• We  resolve  the  problem  of  a  challenged  critical  chain,  while
simultaneously  addressing  situations  with  multiple  critical
chains.

• Our procedure offers logical and computational advantages over
previous ones. The size of a feeding buffer is determined based
on uncertainties of all noncritical chains feeding it, instead of
only  the  longest  chain.  The  project  buffer  incorporates  both
safety  margins  of  critical  tasks  and  remaining safety  margins
of feeding chains via comparison of feeding chains with their
parallel critical counterparts.

• Based on extensive computational testing for both real and sim-
ulated data, our procedure delivers project schedules with more
accurate estimation of project makespans and smaller feeding
buffers  than  benchmark  methods.  Additional  beneﬁts  of  our
methodology include delayed expenditure, and reduced work-
in-process, rework, and multitasking.

The  remainder  of  this  paper  is  organized  as  follows.
Section 2 provides a literature review and identiﬁes ways in which
CCPM  methodology  is  in  need  of  improvement.  Section  3  pro-
vides  a  formal  description  of  the  problem  and  our  notation.
Section 4  presents our  buffer sizing procedure. Section 5 details
our experimental design for testing the proposed procedure against
several benchmark procedures from the literature. Section 6 pro-
vides the results of a computational study, using a case study of a
real project and a large simulated data set, and identiﬁes various
insights  of  relevance  to  management.  Section  7  presents  some
conclusions and suggestions for future work.

2. Literature review

Goldratt [11] describes task estimates as containing two parts:
an average part and a safety margin. He removes safety margins
from  task  durations  and  includes  half  of  the  sum  of  all  safety
margins along a chain in a buffer at the end. This is the original
buffer sizing approach, known as Cut-and-Paste Method (C&PM).
A  widely  used  alternative  method  is  Root  Square  Error  Method
(RSEM), where the buffer size is the square root of the sum of the
squared safety margins of tasks on the associated chain [13,21,27] .
Ashtiani et al. [1] assume task durations follow lognormal distribu-
tions and use a shape parameter to estimate task safety margins,

which are aggregated as in RSEM. Similarly, Fallah et al. [8] use
the coeﬃcient of variation, skewness and kurtosis of the assumed
lognormal  distribution  to  estimate  buffer  size.  Long  and  Ohsato
[23] employ fuzzy mathematics to estimate activity durations and
safety margins. Gao et al. [9] apply grey system theory to quantify
inherent task uncertainties. Their formula consists of the product
of grey task duration and uncertainty proportion, where the latter
depends on the grey degree and position weight of the task. Zhang
et al. [47] assume that task durations follow Beta distributions and
use optimistic, most likely, and pessimistic durations. They deﬁne
the “elasticity” of task durations using these estimates. The buffer
then incorporates the three estimates and the elasticity.

Other studies estimate buffer sizes by considering not only task
safety margins, but also factors external to the individual tasks that
inﬂuence project performance. These factors include network com-
plexity, resource tightness, task ﬂexibility, risk preference and in-
formation  ﬂow.  Statistical  concepts  such  as  the  normal  and  log-
normal distributions, fuzzy mathematics and simulation techniques
are used to calculate task safety margins. To  quantify the exter-
nal uncertainties, most of these studies use simple mathematical
formulas, while several others apply fuzzy mathematics and risk
assessment approaches. Leach [20] argues that buffer size should
cover both task duration variances and bias, which is anything that
invalidates the aggregation of variances and increases the project
schedule relative to the plan. He provides a list of bias factors, in-
cluding merging paths and multitasking, and suggests increasing
the  buffer  size  in  proportion.  Tukel  et  al.  [38]  use  the  variance
of a lognormal distribution of task durations as the safety margin,
and also incorporate two project attributes, resource tightness and
network complexity, into the buffer. Shi and Gong [34] use fuzzy
mathematics to quantify resource tightness and also consider the
risk preferences of project managers.

Xie et al. [44] propose a modiﬁed RSEM for software develop-
ment projects, by incorporating technical complexity and the tight-
ness of resource constraints. Bie et al. [4] consider the uncertainty
caused by common risk factors, such as weather. They quantify this
uncertainty using the ratio of the number of risk-related tasks to
the total number of tasks in a chain and the proportion of duration
uncertainty of a task that is explained by the risk factor, and incor-
porate it into the variance-based buffer size. Ma and Jiang [25] use
trapezoidal fuzzy numbers to describe task safety margins, and in-
corporate the inﬂuence of task positions. Yu et al. [45] propose a
buffer sizing procedure by incorporating a resource utilization im-
pact factor into the RSEM formula, and the buffers are then mod-
iﬁed according to the free slack values of the tasks. The positive
difference between the initial size of a feeding buffer and the free
slack is added to the initial project buffer.

Ma et al. [26] develop a complex buffer size formula, using the
variance  of  a  normal  distribution  as  the  safety  margin  and  ﬁve
external uncertainties: environment, task or network complexity,
task ﬂexibility, resource tightness and risk preference. Zhang et al.
[49] determine the buffer size by including the difference between
90% - conﬁdence and 50% - conﬁdence task durations as the safety
margin,  and  the  effects  of  resource  tightness  and  network  com-
plexity.  Further,  Zhang  et  al.  [50,51]  consider  comprehensive  re-
source  tightness,  resource  substitutability,  and  resource  usage  in
variance-based  buffer  sizing.  Zhang  et  al.  [48]  also  model  exter-
nal uncertainty caused by information ﬂow between tasks, and add
speciﬁed rework safety time to buffers. Ghoddousi et al. [10] treat
the safety margin in the same way as Ma et al. [26] , but use a
risk assessment approach to analyze the effects of chain complex-
ity and chain ﬂexibility on buffer size. Ma et al. [24] consider risks
of rework, and deﬁne a rework buffer which is added to the es-
timated project makespan. Zarghami et al. [46] assume stochastic
resource availabilities and deﬁne the resource reliability measure
to scale up the RSEM buffers.

2

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

A few papers use Monte Carlo simulation to deﬁne the risk of
overrunning  task  end  time,  and  decide  the  buffer  size  based  on
this information. Hoel and Taylor [15] deﬁne the project buffer size
as the difference between the simulated 90% project completion
time and expected project completion time, but specify the feed-
ing buffer size using free slack. However, Tenera [35] determines
both the project and feeding buffers via Monte Carlo simulation.
Other  works  use  stochastic  models  to  ﬁnd  task  start  times  and
project completion time. Trietsch [36] considers project buffer size
for a completely serial project. He solves a stochastic model of the
project completion time to minimize project cost including delay
penalty, and determines the project buffer based on the standard
deviation of the completion time and a desired service level, i.e.,
probability of on-time completion. A correction for task duration
estimation bias is also considered. Trietsch [37] deﬁnes a feeding
buffer as the nonnegative difference between the latest start time
and the actual start time of a task. He derives actual start times
from a stochastic program that minimizes linear earliness and tar-
diness costs, subject to precedence constraints.

The existing literature does not integrate the project network
structure, when known ex ante, into decisions about the sizes of
buffers. Raz et al. [33] raise this concern by pointing out that there
is  no  clear  buffer  sizing  procedure  for  complex  networks  where
a  given  task  has  both  predecessors  and  successors  from  several
chains. Safety margins of such noncritical tasks could be unnec-
essarily covered by several feeding buffers. The literature ignores
this issue and uses global characteristics such as network complex-
ity to scale up the buffers. As a result, published procedures do not
provide robust estimates of buffer sizes and project makespans for
diverse data sets. Our work directly uses local network structure to
address this issue.

The issue of a challenged critical chain is discussed by Hoel and
Taylor [15] , Herroelen and Leus [13] , Herroelen et al. [14] and Raz
et  al.  [33] .  An  empirical  study  by  Zhao  et  al.  [53]  further  show
that a challenged critical chain occurs frequently over 110 projects.
Three types of solutions to this issue exist in the literature. Tukel
et  al.  [38]  keep  the  critical  chain  unchanged  even  if  one  of  the
feeding chains becomes a longer path. Leach [22 , p.174] uses the
same idea and claims this issue is insigniﬁcant in larger projects.
The second solution determines feeding buffer sizes by considering
the free slacks of feeding chains [15,17,31,45] . The third solution is
by Zhao et al. [53] who propose a two-stage heuristic reschedul-
ing approach. These solutions either determine the feeding buffer
without considering uncertainties of noncritical chains, or simply
add the positive difference of safety margin and free slack of each
feeding buffer to the project buffer. Doing so ignores parallel rela-
tionships between these buffers and results in unnecessarily large
project  buffers.  Herroelen  and  Leus  [13]  suggest  calculating  the
project buffer according to the baseline schedule that already in-
cludes  the  feeding  buffers.  However,  they  do  not  offer  suﬃcient
details for implementation. Our work addresses these issues by in-
corporating uncertainty and both critical and noncritical chain in-
formation into buffer sizing decisions.

3. Preliminaries

Section 3.1 provides a description of the buffer sizing problem.
Section 3.2 describes how task safety margins, an important build-
ing block in buffer sizing, are calculated. Section 3.3 introduces the
extended project network in which our buffer sizing procedure op-
erates.

3.1. Problem description

i  with mean d
≤ r
i  of resource k
k
ik
i

source set R = { 1 , 2 , . . . , m } . Tasks 1 and n are dummy tasks, with
no  duration  or  resource  requirement,  representing  the  start  and
end  points  of  the  project.  Thus,  task  1  is  an  immediate  prede-
cessor of every non-dummy task without other non-dummy pre-
decessors,  and  task  n  is  an  immediate  successor  of  every  non-
dummy  task  without  other  non-dummy  successors.  We  assume
k for each resource k ∈ R through-
there is a constant availability r
out the project horizon, which is a standard assumption in CCPM
and  resource  constrained  project  scheduling  problems  [38] .  Ev-
ery non-dummy task i has a non-preemptive stochastic duration
i , and a constant resource de-
D
mand r
i  is the pri-
mary resource that determines the duration of task i [22, p.170] .
For each task i, let (cid:2)−1
⊆ V \ { i } denote the set of its immedi-
ate predecessors. The set E of precedence relationships is given as
E = { (i, j) : i ∈ (cid:2)−1
, j ∈ V } . For every pair (i, j) ∈ E, task i must be
ﬁnished before the start of j. All the tasks and precedence relation-
ships form an acyclic task-on-node network PN (V, E) [18] . In this
network, precedence relationships (i, j) are denoted by i → j when
referring to chains, and tasks are topologically numbered, mean-
ing that if (i, j) ∈ E, then i < j. A resource contention is a situation
where the total resource demand exceeds the resource availability
during some time period of the project.

i ∈ R . Note the resource k

i  and variance var

j

i

Fig. 1 provides an overview of the main steps of our buffer siz-

ing procedure.

The  ﬁrst  step  in  buffer  sizing  is  critical  chain  identiﬁcation,
i.e., the identiﬁcation of a baseline schedule without resource con-
tentions, considering mean task durations d
i . The CCPM solves this
problem deterministically and protects the schedule using buffers
[13] . It is a special case of the classical resource constrained project
scheduling  problem  (RCPSP,  Demeulemeester  and  Herroelen  [6 ,
p.  203]),  where  each  task  requires  only  one  type  of  resource  in
R .  This  special  case  is  strongly  NP -hard,  even  when  m = 2 , d
i =
= 1  [3] .  The  literature  describes  several  heuris-
= r
1  and  r
k
ik
i
i
tics  to  solve  the  classical  RCPSP,  with  the  objective  of  minimiz-
ing makespan. However, we propose a new heuristic, described in
Appendices B and C , to solve this special case RCPSP. Our heuristic
is designed to produce a few additional precedence relationships
that break resource contentions, and also short project makespans.
The output is the extended precedence relationship set that de-
ﬁnes  the  extended  project  network  for  our  buffer  sizing  proce-
dure.  From  the  extended  network,  we  identify  the  critical  chain
and other noncritical chains via the critical path method. Tasks on
the critical chain are critical tasks and others are noncritical tasks .

Next, a project buffer and feeding buffers need to be located
at the end of chains with well-deﬁned sizes. Our proposed buffer
sizing procedure starts with the following three questions: Given
a critical chain, what are the corresponding feeding chains? What
are the relationships between network structures and buffers, and
also among the buffers themselves? How can buffer sizes be de-
rived  from  the  network  structure  and  the  relationships  among
buffers?

We now provide an illustration of a challenged critical chain.
Consider the project network in Fig. 2 of Leach [22 , p. 173]. The
critical  chain  “4 → 5 → 3 → 6 ” is  given  in  the  top  network  in
Fig. 3 . We insert the project buffer and feeding buffers as in the
bottom network. The buffer size is decided by the Cut and Paste
method  [11] .  With  a  feeding  buffer  added  to  task  2,  the  other
chain, “2 + FB → 3 → 6 ”, becomes longer than the original critical
chain.

3.2. Task safety margins

We consider a project consisting of a task set V = { 1 , 2 , . . . , n } ,
a set E ⊆ V × V  of precedence relationships, and a renewable re-

Technically, a task safety margin is the difference between its
safe and mean durations, and allows for uncertainty in the task du-
ration. As discussed by Patrick [30] , task estimates are probabilistic

3

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Fig. 1.  The proposed buffer sizing procedure.

Fig. 2.  A small project network.

Then the  p-level safe duration is l p (D
i ) , where
l p and z p are the  p · 100% -quantiles of the lognormal distribution
and standard normal distribution [ 13 , p. 565], respectively. Finally,
we have
SM p (i ) = l p (D i ) − d i = exp ( ln (d i ) − (σi ) 2 / 2 + z p · σi ) − d i

i ) = exp (μ

i + z p · σ

(1)

= d i · ( exp ((−σi ) 2 / 2 + z p · σi ) − 1) .

3.3. Extended project network

As discussed above, the baseline schedule includes new prece-
dence  relationships  caused  by  breaking  potential  resource  con-
tentions.  The  extended  project  network  PN (V, (cid:4) E )  consists  of
the  new  precedence  relationships  identiﬁed  by  the  heuristic  in
Appendix  C ,  the  original  precedence  relationships  and  all  tasks.
When new precedence relationships are added, existing ones that
are  now  implied  by  transitivity  are  removed.  Based  on  the  ex-
tended  project  network  PN (V, (cid:4) E )  with  mean  task  durations,  we
carry out a standard critical path analysis and obtain, for each task
i, the Earliest Start Time EST( i ), Latest Start Time LST( i ), Earliest
Finish Time EFT( i ) and Latest Finish Time LFT( i ). The critical chain
consists of tasks with zero total slack, i.e., those for which EFT( i )
= LFT( i ). When there is more than one critical chain, we randomly
choose one, and all other tasks form noncritical chains. Then, we
calculate a late ﬁnish project schedule as an input to our buffer
sizing procedure.

4. Buffer sizing procedure

This section describes our buffer sizing procedure. Fig. 4 illus-
trates the detailed procedure. Section 4.1 presents the network de-
composition  procedure.  Based  on  the  extended  project  network
derived  from  critical  chain  identiﬁcation,  this  procedure  consid-
ers  deterministic  task  durations  and  allows  uncertainties  to  be
absorbed  by  buffers.  Section  4.2  describes  feeding  buffer  sizing.
Section 4.3 uses the decomposed network and the feeding buffers
to determine the project buffer size.

4.1. Decomposition

Decomposition of the  project  network  starts from the  identi-
ﬁed critical chain, and provides an understanding of the relation-
ships between network structure and buffers. We denote critical
and noncritical tasks by c and  ˜ c , respectively. Suppose the criti-
cal  chain  for  PN (V, (cid:4) E ) ,  excluding  dummy  start  and  end  tasks,  is
c 1 → c 2 → . . . → c q , where q is the number of non-dummy criti-
cal tasks. For the start and ﬁnish time ST (c
i ) of every
critical task c
ST (c i ) = EST (c i ) = LST (c i ) ,  FT (c i ) = EFT (c i ) = LFT (c i ) ,

i ) and FT (c

i , we have

Fig. 3.  A challenged critical chain.

and used under the assumption of uncertainty. Hence, we deﬁne
the  p · 100% -level safe duration as the number that guarantees a
probability p of task completion, where the value of p depends on
task characteristics and risk preferences. Given a mean task dura-
i of task i, we denote its general safety margin by SM (i ) and
tion d
specify its p-level safety margin by SM p (i ) . Intuitively, project and
feeding buffers absorb uncertainty by incorporating the safety mar-
gins of tasks on the critical and noncritical chains, respectively.

We  assume  that  task  durations  { D

i }  are  independent  lognor-
mally distributed random variables with known means and stan-
dard deviations. Many works on buffer sizing, such as Tukel et al.
[38] ,  Bie  et  al.  [4]  and  Zhang  et  al.  [48] ,  also  use  the  lognor-
mal distribution to describe uncertain task durations. Alternatively,
the Beta and normal distributions can be used. However, the for-
mer requires speciﬁcation of four parameters rather than two [39] ,
and the latter is unsuitable since task durations are always pos-
itive. Based on this assumption, we calculate task safety margins
i ) .
as follows. Let the stochastic duration of task i be D
i =
Then, the mean d
i and variance var
i + (σ
exp (μ

i , σ
i can be written as d

i ) 2 / 2) and

i ∼ LN (μ

i of D

var i = exp (2 μ + (σi ) 2 )( exp ((σi ) 2 ) − 1) = (d i ) 2 ( exp ((σi ) 2 ) − 1) .

Conversely, μ
(cid:2)
i / (d
1 + var
ln

i and σ
(cid:3)
i ) 2

and

i can be represented by d

i and var

i as (σ

i ) 2 =

(cid:2)
μi = ln (d i ) − (σi ) 2 / 2 = ln (d i ) − ln

(cid:3)
1 + var i / (d i ) 2
/ 2 .

4

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Fig. 4.  Buffer sizing procedure illustration.

and
FT (c i ) = ST (c i +1 ) ,  i = 1 , 2 , . . . , q,

where c q +1 is the dummy end task n .

(2)

Proposition  1. Given  a  critical  chain,  Eq.  (2)  indicates  the  re-
dundancy  of  some  precedence  relationships  between  noncritical
tasks.  Speciﬁcally,  for  every  three  precedence  relationships  ( ˜ c
k ) ,
( ˜ c
k ) is redun-
j , c
dant.

k ) , the precedence relationship ( ˜ c

i +1 ) , and (c

j , ˜ c

j , ˜ c

i , ˜ c

Proof. The second and third precedence relationships imply
LFT ( ˜ c j ) ≤ ST (c i +1 ) ,  FT (c i ) ≤ EST ( ˜ c
Then, the critical chain relationship FT (c
k ) .
LFT ( ˜ c j ) ≤ EST ( ˜ c
Thus, the precedence relationship ( ˜ c

k ) is redundant.  (cid:2)

i +1 ) implies

i ) = ST (c

j , ˜ c

k )

We  name  as  conditionally  redundant  the  precedence  relation-
ships that become redundant according to Proposition 1 , since they
depend  on  the  critical  chain  that  is  identiﬁed.  We  delete  these
precedence relationships from (cid:4) E for the purposes of network de-
composition for a given critical chain, but retain them when form-
ing a complete schedule. This deletion does not compromise task
safety margins.

Based on the identiﬁed critical chain, we deﬁne the critical time
interval and (minimal) block as follows for the decomposition pro-
cedure.

i ) , FT (c

i ) = [ ST (c

i , the corresponding critical

Deﬁnition 1. For every critical task c
i )) .
i ) , FT (c
time interval is CTI (c
Deﬁnition 2. A block of the project network PN (V, (cid:4) E ) , represented
by a block time interval BTI = [ ST (c
j , is a com-
ponent  of  PN (V, (cid:4) E )  that  includes  the  partial  critical  chain  c
i →
. . . → c
j and satisﬁes the following three conditions: (a) every task
v ∈ V  in the component has EST (v ) ≥ ST (c
j ) ;
(b)  any  task  v ∈ V  outside  the  component  has  either  LFT (v ) ≤
ST (c
j ) ;  and  (c)  every  noncritical  task  in  the
component  has  no  precedence  relationship  with  any  noncritical
task outside the component. A minimal block is a block for which
any of its sub-components in PN (V, (cid:4) E ) is not a block.

i ) and LFT (v ) ≤ FT (c

i )  or  EST (v ) ≥ FT (c

j )) with c

i ≤ c

Remark 1. Conditions (b) and (c) in Deﬁnition 2 guarantee that a
block includes all relevant tasks and precedence relationships on
which a feeding buffer depends. Therefore, the determination of
feeding buffers can be made for each block individually.

Given the above deﬁnitions, we propose the following proce-
dure  to  decompose  the  network  PN (V, (cid:4) E )  into  minimal  blocks.
The algorithm starts by identifying critical time intervals and then
builds up disjoint minimal block time intervals by relating tasks
to them while guaranteeing that no immediate precedence rela-
tionship exists between any pair of noncritical tasks from different
blocks.

Algorithm MB

(0). Initialization.  Compute  EST (v )  and  LFT (v )  for  every  non-
i ) =
dummy task v ∈ V, identify the critical chain and let CTI (c
[ ST (c

i )) , i = 1 , 2 , . . . , q .

i ) , FT (c

(1). Compute  initial  time  intervals.  For  every  non-dummy  task  v ∈
V,  ﬁnd  the  largest  ST (c
j ) ≥
LFT (v ) .  We  say  this  task  is  related  to  the  time  interval
[ ST (c

i ) ≤ EST (v )  and  the  smallest  FT (c

i ) , FT (c

j )) .

(2). Obtain disjoint time intervals. Replace any two non-disjoint time
intervals identiﬁed in Step (1) by their union. Correspondingly,
the tasks related to the two intervals become related to their
union. Repeat until all time intervals are disjoint.

(3). Obtain  ﬁnal  time  intervals.  If  there  is  a  precedence  rela-
tionship  connecting  two  noncritical  tasks  respectively  re-
lated  to  two  (disjoint)  time  intervals  [ ST (c
j ))  and
[ ST (c
i (cid:9) ) , create a new time inter-
val [ ST (c
j (cid:9) )) to replace all time intervals that are its sub-
sets. All relevant tasks are related to this new time interval. Re-
peat until no such precedence relationship connects two time
intervals.

j (cid:9) )) with FT (c

j ) ≤ ST (c

i (cid:9) ) , FT (c

i ) , FT (c

i ) , FT (c

(4). Output BTIs and minimal blocks. Each remaining BTI deﬁnes a
minimal block consisting of all related tasks and the precedence
relationships between them.

(cid:3)
(cid:2)
The  Algorithm  MB  ﬁnds  the  minimal  blocks  of  network
PN (V, (cid:4) E )  in  O
n 2
time  as  proved  in  Appendix  E .  The  following
remark shows the relations between the minimal blocks and the
critical chain and the project network.

Remark 2. Each minimal block contains at least one critical task.
Every pair of consecutive minimal blocks are connected by a prece-
dence relationship between the last and ﬁrst critical tasks, respec-
tively, in the two blocks. Also, the sequence of all minimal blocks
deﬁnes the extended project network without the conditionally re-
dundant precedence relationships.

The  example  below  illustrates  the  block  deﬁnition  and  Algo-
rithm  MB  using  the  adapted  data  of  a  real-life  project  C201211
[2,29,42] , which is Provided in Table D.1 in Appendix D .

5

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Table 1
Information for extended network of project C201211.

Tasks

2

ST
FT
EST
LFT

0
12
0
12

5

12
29
12
29

8

29
39
29
39

11

39
46
39
46

12

3

46  ×
52  ×
0
46
12
52

4

×
×
0
12

6

×
×
12
29

7

×
×
29
39

9

×
×
39
46

10

×
×
39
46

13

×
×
43
52

Table 2
Minimal blocks for project C201211.

BTI

Tasks

Precedence relationships

Block 1
Block 2
Block 3
Block 4

[0,12)
[12,29)
[29,39)
[39,52)

2,3,4
5,6
7,8
9 , 10 , 11 , 12 , 13

(9 , 12) , (9 , 13) ,
(10 , 12) , (10 , 13) , (11 , 12)

4.2. Feeding buffers

Fig. 5.  Extended network of project C201211.

Example 1.  Fig. 5 shows the network derived from the data of
Project C201211. Tasks 1 and 14 are the dummy start and end, re-
spectively. The critical chain is 2 → 5 → 8 → 11 → 12 . The prece-
dence relationships are represented by arrows from the end of a
predecessor task to the start of a successor task. Note there is also
a precedence relationship between every two consecutive critical
tasks.

Given the above critical chain, we ﬁrst delete from the extended
project network the conditionally redundant precedence relation-
ships (3,6), (4,6), (6,7), (7,9), and (7,10). The network is then de-
composed into four minimal blocks using Algorithm MB, as shown
below.

(0). Table 1 shows the initial information. The CTIs are:

CTI (2) = [ ST (2) , FT (2)) = [0 , 12) ;
CTI (5) = [ ST (5) , FT (5)) = [ 12 , 29) ;
CTI (8) = [ ST (8) , FT (8)) = [29 , 39) ;
CTI (11) = [ ST (11) , FT (11)) = [39 , 46) ;
CTI (12) = [ ST (12) , FT (12)) = [46 , 52) .

(1). For each task i, we compare EST( i ) and LFT( i ) with all CTIs to
ﬁnd the related time intervals. For example, for task 13 we have
EST (13) = 43 and LFT (13) = 52 . Then, ST (11) = 39 is the largest
ST ≤ 43 and FT (12) = 52 is the smallest FT ≥ 52 , hence task 13
is related to the time interval [39,52). The identiﬁed time in-
tervals and their related tasks are: [0 , 12) ∼ { 2 , 3 , 4 } ; [12 , 29) ∼
{ 5 , 6 } ;  [29 , 39) ∼ { 8 , 7 } ;  [39 , 46) ∼ { 11 , 9 , 10 } ;  [39 , 52) ∼ { 13 } ;
[46 , 52) ∼ { 12 } .

(2). First, [39,46) and [39,52) are replaced by their union [39,52),
and  its  related  tasks  are  { 11 , 9 , 10 , 13 } .  Then,  since  intervals
[39,52) and [46,52) are not disjoint, we replace them by [39,52),
and  its  related  tasks  are  { 11 , 12 , 9 , 10 , 13 } .  The  ﬁnal  disjoint
time intervals are [0,12), [12,29), [29,39) and [39,52).

(3). For every two of these disjoint time intervals, there is no prece-
dence relationship connecting noncritical tasks respectively re-
lated to them.

j , c

Within all minimal blocks of network PN (V, (cid:4) E ) , where there is
i ) between noncritical
an immediate precedence relationship ( ˜ c
j ) to the end of task
and critical tasks, we add a feeding buffer FB ( ˜ c
j ) in every precedence relationship
˜ c
j and replace ˜ c
i ) , to con-
j ) is set to ST (c
that includes  ˜ c
struct a late-ﬁnish schedule. According to Remark 1 , we ﬁrst de-
ﬁne an auxiliary graph G (B ) for every minimal block B, to describe
the relative positions of feeding chains and feeding buffers and to
prepare for buffer sizing, as described in Sections 4.2.2 –4.2.4 and
4.3 .

j + FB ( ˜ c
j with ˜ c
j . The end time of FB ( ˜ c

4.2.1. Auxiliary graph

The auxiliary graph G (B ) = (V (B ) , A (B )) for block B is a directed
graph with node set V (B ) and arc set A (B ) deﬁned as follows. Node
set V (B ) consists of two types of nodes:

• CTI nodes for the start time ST (c

i ) of every
i in B . In particular, for any two consecutive critical
i +1 ) are treated as one
i +1 , nodes FT (c

i ) and end time FT (c

critical task c
tasks c
i and c
node and denoted by FT (c

i ) and ST (c
i +1 ) .

i ) : ST (c

• Noncritical-task nodes for any noncritical task  ˜ c

j  in B . In par-
j has either no successor in B or a critical-task
j and

j ) is added to  ˜ c

ticular, if task  ˜ c
successor in B, then a feeding buffer FB ( ˜ c
j ) .
the node is ˜ c
Arc set A (B ) consists of three types of arcs:

j + FB ( ˜ c

• Arcs connecting CTI nodes: for every critical task c

is an arc from node ST (c

i ) to node FT (c
• Arcs connecting CTI nodes and noncritical-task nodes. For each

i ) .

i in B, there

noncritical task ˜ c
• If it has no predecessor in B, then there is an arc from the

j in B :

start-time node BTI( B ), which is a CTI node, to node ˜ c

j ;

• If it has a critical-task predecessor c

arc from node FT (c

i ) to node ˜ c
j ;

i in B, then there is an

• If it has no successor in B, then it is node ˜ c

j ) . From
this node there is an arc to the end-time node BTI( B ), which
is a CTI node;

j + FB ( ˜ c

• If it has a critical task successor c

i in B, then it is node ˜ c

j +

FB ( ˜ c

j ) . From this node there is an arc to node ST (c
• Arcs  connecting  noncritical-task  nodes,  i.e.,  for  every  prece-
j )  between  noncritical  tasks  (with  or
i (or

dence  relationship  ( ˜ c
without feeding buffers) in B, there is an arc from node  ˜ c
i + FB ( ˜ c
˜ c

i ) ) to node ˜ c

j + FB ( ˜ c

j (or ˜ c

j )) .

i , ˜ c

i ) .

(4). The  four  ﬁnal  time  intervals  deﬁne  four  minimal  blocks,  as

The example below constructs a block auxiliary graph of Project

summarized in Table 2 .

C201211.

6

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Deﬁnition 3. Given every FC w ( ˜ c
ical tasks determining FCSM w ( ˜ c
noted by EFC w ( ˜ c
cessor CTI nodes in G (B ) by P (cid:9)

j ) , we deﬁne the chain of noncrit-
j ) as an effective f eeding chain de-
j ) , and denote its immediate predecessor and suc-
j ) and S (cid:9)
w ( ˜ c
For scenario (a) in Remark 3 , nodes P (cid:9)
w ( ˜ c

j ) , respectively.
j ) and S (cid:9)
w ( ˜ c
j ) , respectively. In scenario (b), since EFC w ( ˜ c

and S( ˜ c
mediate CTI predecessor in G (B ) , we treat S( ˜ c
j ) is S( ˜ c
w ( ˜ c
cessor of FC u ( ˜ c

j ) are P w ( ˜ c
j )
j ) has no im-
k ) , i.e., the CTI suc-
j ) .

j ) , while S (cid:9)

k ) , as P (cid:9)

w ( ˜ c

w ( ˜ c

k ) → ˜ c

j ) :
k + FB ( ˜ c

We present an example of calculating feeding chain safety mar-
gins and deﬁning effective feeding chains. Suppose there is a feed-
ing chain FC w ( ˜ c
P w ( ˜ c j ) (cid:10) ˜ c
where its CTI predecessor and successor are separated by (cid:10) from
the chain. The corresponding feeding chain of FB ( ˜ c
k ) (cid:10) S( ˜ c
k + FB ( ˜ c
FC u ( ˜ c
j ) . Then, we have
where P u ( ˜ c

l → ˜ c j + FB ( ˜ c j ) (cid:10) S( ˜ c j ) ,

k ) :  P u ( ˜ c

k ) is

k ) ,

k ) (cid:10) ˜ c
k ) = P w ( ˜ c
(cid:5)

FCSM w ( ˜ c j ) =

( SM ( ˜ c

l )) 2 + ( SM ( ˜ c j )) 2 ,  FCSM u ( ˜ c

k ) = SM ( ˜ c

k ) .

The effective feeding chains are respectively:
EFC w ( ˜ c j ) :  S( ˜ c

k ) (cid:10) ˜ c
(cid:10) ˜ c

l → ˜ c j (cid:10) S( ˜ c j ) ,  and EFC u ( ˜ c
k (cid:10) S( ˜ c

k ) .

k ) :  P u ( ˜ c

k )

4.2.3. Upper limits

To avoid the issue of a challenged critical chain, we deﬁne the
j ) has a length
j ) guaranteeing that every FC w ( ˜ c
upper limit FB ( ˜ c
not greater than S( ˜ c
j ) , i.e., the difference of time values
of two CTI nodes, given mean estimates of the task durations. This
generates the following constraints on FB ( ˜ c

j ) − P w ( ˜ c

j ) :

(cid:6)

d ˜ c

k +

(cid:6)

l )
FB ( ˜ c

j )

l ) on FC w ( ˜ c

k on FC w ( ˜ c
FB ( ˜ c
˜ c
≤ S( ˜ c j ) − P w ( ˜ c j ) ,  w = 1 , . . . , W.
Since there can be other feeding buffers besides FB ( ˜ c

j )

(3)
j ) in some
j ) could depend on other

of its feeding chains, the upper limit FB ( ˜ c
feeding buffers. For example, suppose we have a chain FC w ( ˜ c
k ) → ˜ c j + FB ( ˜ c j ) (cid:10) S( ˜ c j ) ,
P w ( ˜ c j ) (cid:10) ˜ c
where the corresponding feeding chain of FB ( ˜ c
k + FB ( ˜ c
FC u ( ˜ c

k ) :  P u ( ˜ c

k + FB ( ˜ c

k ) (cid:10) S( ˜ c

k ) (cid:10) ˜ c

k ) is

k ) .

j ) :

Then, the two feeding buffers should satisfy the constraints

k + FB ( ˜ c

k ) ≤ S( ˜ c
d ˜ c
≤ S( ˜ c j ) − P w ( ˜ c j ) .

k ) − P u ( ˜ c

k ) ,  and d ˜ c

k + FB ( ˜ c

k ) + d ˜ c

j + FB ( ˜ c j )

To  calculate  the  upper  limits  for  all  feeding  buffers  within
a  block  B,  we  solve  a  linear  program  LP (B )  with  the  objective
of  maximizing  the  sum  of  the  feeding  buffers,  subject  to  con-
straints (3) . The sizes of the feeding buffers are decision variables.
Let V (B, FB ) denote the set of noncritical tasks to which feeding
buffers are added. The model is
(cid:7)
j ∈ V (B, FB ) FB ( ˜ c j )
LP (B )  max
˜ c

s.t.  Constraints of FB ( ˜ c j ) ,  ∀ ˜ c j ∈ V (B, FB ) ,

(4)

FB ( ˜ c j ) ≥ 0 ,  ∀ ˜ c j ∈ V (B, FB ) .

An optimal solution to LP (B ) gives upper limits FB for feeding
buffers in block B . The following theorem guarantees the existence
of an optimal solution.

Theorem 1. For the linear program LP (B ) , there exists a feasible ﬁ-
nite optimal solution.

Fig. 6.  G (B 4 ) for block 4 of project C201211.

Example 2. We construct the auxiliary graph G (B 4 ) for Block 4 of
Project C201211, as shown in Fig. 6 .

Based  on  the  above  deﬁnition  of  G (B ) ,  we  apply  depth-ﬁrst
search by Cormen et al. [5 , pp. 594–610] to ﬁnd all feeding chains
j ) , there is at least one feeding
in G (B ) . For each feeding buffer FB ( ˜ c
chain. Suppose there are W  feeding chains, denoted by FC w ( ˜ c
j ) ,
w = 1 , . . . , W, feeding the buffer FB ( ˜ c
j ) . The size of every feeding
buffer  depends  on  two  factors.  One  is  the  safety  margins  of  its
feeding chains, and the other is an upper limit that ensures the
critical chain is not challenged by the insertion of feeding buffers.
We denote these two factors, respectively, by feeding chain safety
margins FCSM and upper limits FB .

4.2.2. Feeding chain safety margins

j + FB ( ˜ c

j )  have  two  properties:  (a)  each  FC w ( ˜ c

Feeding chain safety margins are calculated based on feeding
j )  feeding  the  buffer
chain  properties.  The  feeding  chains  FC w ( ˜ c
FB ( ˜ c
j )  consists  of  only
noncritical-task nodes, with or without a feeding buffer, and ends
j ) ,  the  immediate pre-
j ) ;  (b) for each  FC w ( ˜ c
with node  ˜ c
decessor of its start node and the immediate successor of its end
node  are  CTI  nodes  in  G (B ) .  We  denote  the  two  CTI  nodes  by
P w ( ˜ c
j )
j ) and S( ˜ c
is the same S( ˜ c

j ) . The successor CTI node for every chain FC w ( ˜ c
j ) .

We denote the safety margin of chain FC w ( ˜ c

j ) .
It aggregates safety margins of noncritical tasks on the chain us-
ing the square root of the sum of squares of these safety margins,
which is a widely used approach in the literature for generating
reliable buffer sizes [27,38,46,49] . Speciﬁcally, the following remark
describes the calculation of feeding chain safety margins.

j ) by FCSM w ( ˜ c

j + FB ( ˜ c

j ) involves two possible sce-
Remark 3. The calculation of FC w ( ˜ c
j )  is  a  feeding  chain  with  all  nodes  having  no
narios:  (a)  FC w ( ˜ c
j ) . Then,
feeding buffer added, except for the end node  ˜ c
j )  is  deﬁned  as  the  square  root  of  the  sum  of  squared
FCSM w ( ˜ c
j , in the chain. (b)
safety margins of all noncritical tasks, including ˜ c
FC w ( ˜ c
j ) is a feeding chain with more than one node having a feed-
ing buffer added. Suppose in the chain the last feeding buffer pre-
k ) ,
ceding FB ( ˜ c
k ) . The corresponding feeding chain FC u ( ˜ c
where u denotes the serial number of feeding chains for FB ( ˜ c
k ) ,
j )  starting  from  its  ﬁrst  node  and  ending  at
is  a  part  of  FC w ( ˜ c
j ) is deﬁned as the square root of the
k + FB ( ˜ c
˜ c
j ) ,
sum of squared safety margins of tasks between FB ( ˜ c
including ˜ c

k ) . Then, FCSM w ( ˜ c

k ) and FB ( ˜ c

j ) is FB ( ˜ c

j and excluding ˜ c

k , in the chain.

Subsequently, we deﬁne the effective feeding chain given every
feeding chain. This deﬁnition is helpful for understanding the cal-
culation of feeding chain safety margins as well as determining the
project buffer as described in Section 4.3 .

7

B. She, B. Chen and N.G. Hall

Proof. The standard form of LP (B ) is
(cid:2)
LP (B )  max  1

x

s.t.  Ax ≤ b ,

x ≥ 0 ,

where vector x denotes feeding buffers in B ; every element of ma-
trix A is either 1 or 0 and each column of A has at least one el-
ement equal to 1, since each feeding buffer enters at least one of
constraints (3) ; vector b derived from transformation of constraints
(3) is nonnegative because the critical chain is the longest path.
This problem is feasible since there is a feasible solution at x = 0 .

Its dual problem is
(cid:2)
Dual-LP (B )  min  b
s.t.  A

y
(cid:2)
y ≥ 1 ,

y ≥ 0 ,

which has a feasible solution at y = 1 .

From strong duality, since LP (B ) and its dual are both feasible,

they both have feasible ﬁnite optimal solutions.  (cid:2)

Omega 102 (2021) 102382

Table 3
FBs, FCs, EFCs, constraints of FBs and FCSMs for block 4.

FB
FC
EFC
Constraints of FB
FCSM
FB
FC
EFC
Constraints of FB
FCSM
FB
FC

EFC

Constraints of FB

FCSM

FB (9)
FC 1 (9) :  ST (11) (cid:10) 9 + FB (9) (cid:10) FT (11)
EFC 1 (9) :  ST (11) (cid:10) 9 (cid:10) FT (11)
d 9 + FB (9) ≤ FT (11) − ST (11)
FCSM 1 (9) = SM (9) = 0 . 92
FB (10)
FC 1 (10) :  ST (11) (cid:10) 10 + FB (10) (cid:10) FT (11)
EFC 1 (10) :  ST (11) (cid:10) 10 (cid:10) FT (11)
d 10 + FB (10) ≤ FT (11) − ST (11)
FCSM 1 (10) = SM (10) = 0 . 46
FB (13)
FC 1 (13) :  ST (11) (cid:10) 9 + FB (9) → 13 + FB (13) (cid:10) FT (12)
FC 2 (13) :  ST (11) (cid:10) 10 + FB (10) → 13 + FB (13) (cid:10) FT (12)
EFC 1 (13) :  FT (11) (cid:10) 13 (cid:10) FT (12)
EFC 2 (13) :  FT (11) (cid:10) 13 (cid:10) FT (12)
d 9 + FB (9) + d 13 + FB (13) ≤ FT (12) − ST (11)
d 10 + FB (10) + d 13 + FB (13) ≤ FT (12) − ST (11)
FCSM 1 (13) = SM (13) = 1 . 15
FCSM 2 (13) = SM (13) = 1 . 15

4.2.4. Feeding buffer size

The feeding chain safety margins and upper limits, as discussed

The optimal solution is FB (9) = 3 , FB (10) = 5 , FB (13) = 1 . Then, we
have

above, determine the feeding buffer size as follows. Let
FB 0 ( ˜ c j ) = max { FCSM w ( ˜ c j ) ,  w = 1 , . . . , W } .
j ) is
Then, the size of FB ( ˜ c

FB

∗( ˜ c j ) = min { FB 0 ( ˜ c j ) , FB ( ˜ c j ) } .

(5)

We understand it is common practice that task durations and
start  times  are  integers,  in  which  case  we  need  integer-valued
feeding buffers, which are deﬁned as
(cid:10)
(cid:9)
(cid:8)
(cid:11)
FB 0 ( ˜ c j )
FB † ( ˜ c j ) = min {
} .
FB ( ˜ c j )
,

∗( ˜ c

The buffer size deﬁned above guarantees that FB

j ) exceeds
j ) , nor the maximal quantity of safety
neither the upper limit FB ( ˜ c
j ) < FB 0 ( ˜ c
j ) ,
margin that should be covered. When FB
∗( ˜ c
j ) covers
there exists a chain FC
j ) . In this case, the re-
only a part of its safety margin FCSM
j ) should be included within
maining quantity FCSM
the project buffer in addition to the safety margins of the critical
tasks. We now present one of our main results.

j ) = FB ( ˜ c
j ) , 1 ≤ ¯w ≤ W, for which FB
¯w ( ˜ c

j ) − FB

¯w ( ˜ c

¯w ( ˜ c

∗( ˜ c

∗( ˜ c

Theorem 2. The insertion of feeding buffers deﬁned in (5) keeps the
identiﬁed critical chain unchallenged at the planning stage.

Proof.  Eq.  (5)  establishes  that  the  sizes  of  feeding  buffers  do
not exceed the upper limits FB . Constraints (3) further guarantee
that feeding chains with insertion of such buffers do not exceed
the identiﬁed critical chain in length, given mean task durations.
Thus, the identiﬁed critical chain is not challenged at the planning
stage.  (cid:2)

The example below illustrates the feeding buffer sizing proce-

dure for Block 4 of Project C201211.

Example 3. For Block 4, values of ST and FT are listed in Table 1 ;
the feeding buffers, feeding chains, constraints of feeding buffers
and feeding chain safety margins are listed in Table 3 ; and task
durations and safety margins are provided in Table D.1 .

To calculate the upper limits FB , we solve the linear program

LP( B 4 ):
LP (B 4 )  max  FB (9) + FB (10) + FB (13)

s.t.  Constraints on FB (9) , FB (10) , and FB (13) ,

FB (9) , FB (10) , FB (13) ≥ 0 .

8

∗(9) = min { FB 0 (9) , FB (9) } = min { SM (9) , 3 } = 0 . 92 (1) ,
∗(10) = min { FB 0 (10) , FB (10) } = min { SM (10) , 5 } = 0 . 46 (1) ,
∗(13) = min { FB 0 (13) , FB (13) } = min { SM (13) , 1 } = 1 (1) ,

FB

FB

FB

where the integer-valued feeding buffers are shown in the brack-
ets.

4.3. Project buffer

Given that all feeding buffers have been sized, we now deter-
mine the project buffer to protect the critical chain and the overall
project. According to Remark 2 , the project buffer integrates block
safety margins, which are calculated ﬁrst in Section 4.3.1 . Then, the
project buffer size is given in Section 4.3.2 .

4.3.1. Block safety margin

A block safety margin is the difference between the safe esti-
mate of completion time of all tasks in a block and the expected
length  of  the  critical  chain  included  in  the  block.  Therefore, the
safety margin BSM (B ) for minimal block B covers both the safety
margins of critical tasks and the remaining safety margins of effec-
tive feeding chains deﬁned as follows.

Deﬁnition  4. The  remaining  safety  margin  (RSM)  of  an  effective
j ) is the safety margin of this chain that is
feeding chain EFC w ( ˜ c
∗( ˜ c
j )) + ,
j ) = ( FCSM w ( ˜ c
j ) ,  i.e.,  RSM w ( ˜ c
not  covered  by  FB
where FCSM w ( ˜ c

j ) is calculated according to Remark 3 .

j ) − FB

∗( ˜ c

Wherever there is a feeding chain EFC w ( ˜ c
ﬁned. For example, consider the feeding chains
FC w ( ˜ c j ) :  P w ( ˜ c j ) (cid:10) ˜ c
k ) (cid:10) ˜ c
k ) :  P u ( ˜ c
FC u ( ˜ c

k + FB ( ˜ c
k + FB ( ˜ c

k ) → ˜ c
k ) (cid:10) S( ˜ c

l → ˜ c j + FB ( ˜ c j ) (cid:10) S( ˜ c j ) ,
k ) .

j ) , an RSM w ( ˜ c

j ) is de-

The corresponding effective feeding chains are
EFC w ( ˜ c j ) :  S( ˜ c
k ) :  P u ( ˜ c
EFC u ( ˜ c

l → ˜ c j (cid:10) S( ˜ c j ) ,
k (cid:10) S( ˜ c

k ) (cid:10) ˜ c
k ) (cid:10) ˜ c

k ) .

Then we have
RSM w ( ˜ c j ) = ( FCSM w ( ˜ c j ) − FB
k ) − FB
k ) = ( FCSM u ( ˜ c
RSM u ( ˜ c

∗( ˜ c j ))
∗( ˜ c
k ))

+ ,
+ .

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Then, we deﬁne the critical counterpart of each effective feed-
ing chain to enable comparisons of safety margins between critical
tasks and noncritical chains for developing an algorithm to calcu-
late the block safety margin BSM (B ) accurately.

Deﬁnition 5. We deﬁne the chain consisting of critical tasks that
j ) as the critical counter-
are processed concurrently with EFC w ( ˜ c
j ) . Speciﬁcally, this is the
j ) , and denote it by CCP w ( ˜ c
part of EFC w ( ˜ c
chain of critical tasks forming the time interval [ P (cid:9)
j ) , S (cid:9)
j )) , as
described in Deﬁnition 3 .

w ( ˜ c

w ( ˜ c

The algorithm below determines block safety margins covering
both  safety  margins  of  critical  tasks  and  remaining  safety  mar-
j )  values  to
gins  from  noncritical  chains.  Adding  all  the  RSM w ( ˜ c
the block safety margin would create an unreasonably large project
buffer.  Therefore,  we  compare  the  safety  margin  of  the  critical
counterpart CCP w ( ˜ c
j ) considering concurrent pro-
cessing, and incorporate only the greater value. If a critical coun-
terpart corresponds to different effective feeding chains, we com-
pare it with all related remaining safety margins and incorporate
only the maximal value.

j ) with RSM w ( ˜ c

Algorithm BSM

(0). For each FB ( ˜ c

j ) in B, we calculate the initial values:

(cid:9)
(cid:9)
w ( ˜ c j ) , CCP w ( ˜ c j ) ,  w = 1 , . . . , W.
w ( ˜ c j ) , S
EFC w ( ˜ c j ) , RSM w ( ˜ c j ) , P
(1). Find all EFCs whose critical counterpart consists of a single crit-
¯i , we deﬁne

¯i . For each c
ical task c
(cid:12)
SM (c ¯i ) = max
SM (c ¯i ) ,
(cid:13)
.
RSMs of all EFCs corresponding to c ¯i

For every other critical task c

(2). For every other EFC w ( ˜ c

i in B, we deﬁne SM (c

i ) .
j ) for which the critical counterpart con-
j ) =

i ) = SM (c

(cid:14)

sists  of  at  least  two  critical  tasks,  we  deﬁne  BSM w (B, ˜ c
max { BSM 0 (B ) , BSM 1 (B ) } , where
(cid:7)
i ∈ B ( SM (c i )) 2 ,
c
(cid:7)
i ∈ ˜ B ( SM (c i )) 2 + ( RSM w ( ˜ c j )) 2 ,
c

BSM 1 (B ) =

BSM 0 (B ) =

(cid:14)

i ∈ B  denotes  critical  tasks  in  B,  while  c

i ∈ ˜ B  denotes
and  c
those  critical  tasks  in  B  with  CTIs  outside  the  time  interval
[ P (cid:9)

w ( ˜ c

j ) , S (cid:9)
j )) .
(3). Finally, we have

w ( ˜ c

BSM (B ) = max { BSM w (B, ˜ c j ) ,
for all EFC w ( ˜ c j ) as described in Step (2) } .
In particular, when there is no such EFC w ( ˜ c

BSM (B ) = BSM 0 (B ) =

(cid:14)

(cid:7)
i ∈ B ( SM (c i )) 2 .
c

j ) , we have

Let #(B ) denote the number of effective f eeding chains in block
B .  Then,  the  time  complexity  of  Algorithm  BSM  is  O ( #(B ) )  as
proved in Appendix F .

4.3.2. Project buffer size

Finally, we determine the project buffer, given all block safety
margins in the network PN (V, (cid:4) E ) obtained in Section 4.3.1 . Let  ˜ m
be the number of minimal blocks, then the project buffer size is

(cid:14)

(cid:7)

∗ =

PB

˜ m
i =1 ( BSM (B i )) 2 .

Table 4
Information for determining BSM (B 4 ) .

EFC

EFC 1 (9)
EFC 1 (10)
EFC 1 (13)
EFC 2 (13)

RSM
( FCSM 1 (9) − FB ∗(9)) + = 0
( FCSM 1 (10) − FB ∗(10)) + = 0
( FCSM 1 (13) − FB ∗(13)) + = 0 . 15
( FCSM 2 (13) − FB ∗(13)) + = 0 . 15

9
10
13
13

P (cid:9)
ST (11)
ST (11)
ST (12)
ST (12)

S (cid:9)
FT (11)
FT (11)
FT (12)
FT (12)

CCP

11
11
12
12

tasks. By integrating block safety margins, the project buffer cov-
ers both the safety margins of the critical chain and the remaining
safety margins of the noncritical chains.

We now summarize the time complexity of the whole buffer
sizing procedure. Let L (n 1 , n 2 ) denote the time required to solve
a  linear  program  with  n 1  constraints  and  n 2  variables.  Then,
for  a  project  PN (V, E) ,  the  time  complexity  of  buffer  sizing  is
(cid:3)
(cid:2)
T max n 2 log n + #( PN ) + L (#( PN ) , n )
,  where  T max =
O
i  and
#( PN )  is  the  number  of  effective  feeding  chains  given  a  critical
chain. The proof is in Appendix G .

(cid:7)
n
i =1 d

For  a  single  project  with  150  tasks,  the  running  time  of  our
procedure  with  MATLAB  R2018a  is  less  than  10  seconds  on  a
personal computer with processor Intel(R) Core(TM) i5-7400 CPU
@3.00 GHZ and installed RAM of 8.00 GB. Since the procedure is
used at the planning stage of projects, this computation time is
small enough for practical use.

The  example  below  describes  the  calculation  of  block  safety
margins  via  Algorithm  BSM  and  the  calculation  of  the  project
buffer for Project C201211.

Example 4. We illustrate the block safety margin decision proce-
dure using Block 4 in Fig. 6 , and then determine the project buffer
for Project C201211. For Step (0), the initial values are provided in
Table 4 .

In Step (1), for the two critical tasks 11 and 12 in the block, we

deﬁne
SM (11) = max { SM (11) , RSM 1 (9) , RSM 1 (10) } = 1 . 61 ,
SM (12) = max { SM (12) , RSM 1 (13) , RSM 2 (13) } = 1 . 38 .

In Step (2), there is no effective feeding chain that corresponds to
a critical counterpart with at least two tasks. In Step (3), we have

(cid:5)

BSM (B 4 ) =

( SM (11)) 2 + ( SM (12)) 2 = 2 . 12 .

In  Step  (4),  we  calculate  the  other  block  safety  margins  for  the
project:
BSM (B 1 ) = 2 . 77 ,  BSM (B 2 ) = 3 . 92 ,  BSM (B 3 ) = 2 . 31 .

The project buffer is

(cid:14)

∗ =

PB

(cid:7)
4
i =1 ( BSM (B i )) 2 = 5 . 73 ,

and the integer-valued project buffer size is 6.

5. Experimental design

We  design  experiments  to  test  the  performance  of  our  pro-
cedure  against  several  benchmark  methods  from  the  literature.
Section 5.1 provides deﬁnitions and motivations for our four per-
formance indicators. Section 5.2 provides details of the ﬁve bench-
mark methods we use. Section 5.3 explains the generation of ran-
dom data and our simulation procedure.

Accordingly, the integer-valued project buffer is PB † = (cid:12) PB
∗
From  Algorithm  BSM  and  (6) ,  we  see  that  PB
(cid:14) (cid:7)
q
i =1

is  at  least
i )) 2 , which is the total of safety margins of the critical

( SM (c

∗(cid:13) .

Once buffer sizing is completed, we output a late-ﬁnish CCPM
schedule  by  applying  a  critical  path  analysis  to  the  extended
project network with feeding and project buffers inserted. Let the

9

(6)

5.1. Performance indicators

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

estimated project makespan be the duration of the baseline sched-
ule amended by the addition of feeding buffers plus the project
buffer, whereas the real project makespan is obtained via simula-
tion. We deﬁne the following four performance indicators for the
CCPM schedule.

• P 1  (MAD):  the accuracy of  the estimated  project makespan,
which is the mean absolute percentage error of the estimated
project makespan from the real project makespan.

• P 2  (REL):  the  reliability  of  the  estimated  project  makespan,
which is the probability that the real project makespan does
not exceed the estimated project makespan.

• P 3 (AFB): the average feeding buffer size, which is the sum of
feeding buffer sizes divided by the number of feeding buffers.
• P 4 (IND): a binary indicator, with P 4 = 1 if the estimated project
makespan is greater than the length of the critical chain given
mean task durations plus the project buffer, and P 4 = 0 if they
are equal.

P 1  measures how far the estimated project makespan is from
the real project makespan. The closer P 1 is to zero, the more accu-
rate is the estimate on average. Speciﬁcally, the percentage abso-
lute error of the estimated project makespan (EPM) from the real
project makespan (RPM) is calculated by
100 | EPM − RPM |
RPM

% .

P 2 measures the reliability of the estimated project makespan.
However,  the  project  company  will  use  the  estimated  project
makespan to bid competitively for contracts and to respond to re-
quests for project work. Hence, a P 2  value of 1 is not ideal, be-
cause it indicates that a lower estimate would still have delivered
the project on time with high reliability, while a higher estimate is
likely to lead to a loss of competitive contracts. On the other hand,
a  low  value  of  P 2  indicates  that  completing  the  project  on  time
will be diﬃcult, and may require expensive emergency procedures.
Moreover, there is a considerable risk of late delivery, which may
incur contract penalties or even hurt the reputation of the project
company. Most companies would expect a probability of on-time
completion,  or  service  level ,  between  0.6  and  0.9  [36] ,  but  this
varies between projects. For example, a project with high strate-
gic value might be undertaken with a lower service level. It is the
role of the project buffer to deliver a service level in the correct
range.

Regarding  the  use  of  P 3 ,  we  observe  that,  given  an  extended
project  network  with  the  identiﬁed  critical  chain,  the  number
of  feeding  buffers  is  ﬁxed.  This  is  because  a  feeding  buffer  is
added  wherever  a  noncritical  task  immediately  precedes  a  criti-
cal  task.  Therefore,  a  smaller  value  of  P 3  indicates  two  beneﬁts.
First, smaller feeding buffers lead to an unchallenged critical chain
and help reduce the cost of rescheduling when the critical chain is
challenged. Second, since insertion of feeding buffers moves non-
critical tasks earlier in the project schedule, smaller buffers move
tasks  less  and  lead  to  later  start  times.  Therefore,  smaller  feed-
ing buffers have additional beneﬁts in delivering late-start sched-
ules and controlling work-in-progress [ 22 , p. 133], delaying costs,
and reducing rework since better information is available about the
project [ 41 , p. 195].

According to Theorem 2 and the deﬁnition of P 4 , a value of zero
indicates the critical chain is unchallenged, which is the case for
the proposed buffer sizing procedure, and a value of one indicates
the opposite.

While we can directly calculate P 3 and P 4 once the project and
feeding buffers are determined, we need to calculate P 1 and P 2 via
simulation. Given d
i for all tasks, we generate random task
durations from lognormal distributions, as described in Section 3.2 .
The real project makespan is calculated using critical path analysis

i and σ

over the extended project network with randomly generated log-
normal task durations.

5.2. Benchmark methods

We compare our buffer sizing procedure, which we call PP, with
the following ﬁve benchmarks using performance indicators P 1 , P 2 ,
P 3 and P 4 :

• Cut and Paste Method (C&PM, Goldratt [11] ),
• Root Square Error Method (RSEM, Newbold [27] ),
• Adaptive Procedure with Density (APD, Tukel et al. [38] ),
• Monte Carlo simulation method (SMC, Tenera [35] ),
• Method of Yu et al. [45] .

The  C&PM  and  RSEM  are  the  most  representative  buffer  siz-
ing methods used as benchmarks in the literature. The APD repre-
sents methods that extend RSEM by scaling up buffer size with a
global network complexity measure. Some other methods extend
RSEM  by  incorporating  measures  of  resource  tightness,  environ-
mental, uncertainty or rework risks, but are rarely used as bench-
marks. The SMC represents buffer sizing methods that use simu-
lation without considering network structure. The Yu2013 method
represents papers that determine buffer size using free ﬂoats, to
avoid the issue of a challenged critical chain.

In the C&PM method [11] , a project or feeding buffer is deﬁned
as half of the sum of safety margins of all tasks on the critical or
longest feeding chain. Since we assume the given task durations
are mean estimates, in C&PM we directly apply task safety mar-
gins calculated in Section 3.2 . Further, as suggested by Newbold
[27 , p. 95], when there is only one task in a feeding chain, we de-
ﬁne the safety margin of this task as the feeding buffer. The RSEM
method deﬁnes the buffer size as the square root of the sum of
squared safety margins of tasks on the associated chain. The APD
method determines feeding buffer size based on variances of log-
normal task durations, VAR, and a network complexity measure K.
For every feeding buffer, K is deﬁned as one plus the total num-
ber of precedence relationships on the sub-network feeding into
the critical chain divided by the total number of tasks on the sub-
network. Then, the buffer size equals K times the square root of
the sum of VARs of tasks on the longest feeding chain. Tukel et al.
[38] use a project buffer consisting of 0% or 20% of the estimated
project makespan for experiments. According to their results, the
latter tends to result in unnecessarily high reliability measures, i.e.,
P 2 > 0 . 9 , indicating large estimated project makespans that would
lead to a loss of competitive contracts, as discussed in Section 5.1 ;
thus,  we  assume  the  project  buffer  size  provided  by  APD  is
zero.

In the SMC method, the project buffer size is the difference be-
tween the simulated end time and the scheduled end time of the
last task in the critical chain. Then, the feeding buffer size is the
difference between the simulated end time and the scheduled end
time of the task to which it is added. The simulated end time is as-
sociated with the p-valued completion ratio, corresponding to the
p-level safety margin described in Section 3.2 . The scheduled end
time is calculated based on late ﬁnish times, given mean estimated
task durations in the project network without buffers inserted. The
method of Yu et al. [45] uses free slack and safety margin to deter-
mine buffer size. Each feeding buffer is the smaller of the free slack
of the task to which it is added and the integrated safety margin of
the longest feeding chain. In this case, the project buffer is found
by integrating the safety margins of tasks on the critical chain plus
the sum of remaining safety margins of all feeding chains, i.e., the
positive differences between the integrated safety margin and the
feeding buffer size. Since they do not decompose the network, all
ﬁve benchmark methods operate on the whole project network.

10

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Table 5
Comparative performance for project C201211.

5.3. Data and simulation

In  addition  to  the  real-life  Project  C201211,  we  use  RanGen2
software [7,28,40,42,43] to generate random project networks. In
the  generator,  there  are  ﬁve  input  parameters:  number  of  tasks,
I 2 (the serial/parallel network indicator), number of resources, re-
source  usage  metric  RU  and  resource  scarceness  metric  RC.  The
I 2  value measures the closeness of a network to a serial or par-
allel network, with I 2 = 0 indicating that all tasks are in parallel
and I 2 = 1 indicating that the network is completely serial. The re-
source usage metric RU is the number of resource types each task
requests. The resource scarceness metric RC is the total demand of
a resource divided by the product of the number of tasks request-
ing the resource and the availability of the resource.

We  generate  random  project  networks  with  150  non-dummy
tasks  each,  and  set  I 2 ∈ { 0 . 25 , 0 . 5 , 0 . 75 } .  Since  all  buffer  sizing
procedures should start from the same extended project network
with resource contentions previously solved by adding new prece-
dence  relationships,  we  directly  set  the  number  of  resources  as
1,  RU  =  0,  and RC  =  0  for  the  resource  parameters  to  generate
such  extended  networks  without  resource  contentions.  For  each
set of these parameters, we generate 30 random project networks.
Therefore,  there  are  90  project  networks  in  total.  We  treat  the
task  durations  generated  as  mean  values.  We  assume  that  the
lognormal standard deviations of all task duration variables in a
project  have  the  same  value σ .  According  to  Ashtiani  et  al.  [1] ,
the  lognormal  standard  deviation  σ can  be  reasonably  assigned
to  a  value  in  (0,0.5].  In  our  buffer  sizing  simulations,  we  vary
the  value  of  σ ∈ { 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 }  and  p ∈ { 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 } .
The  value  of  p refers  to  the  p · 100% -conﬁdence  level  when  cal-
culating  the  task  safety  margins  within  PP,  C&PM,  RSEM  and
Yu2013, and the buffer size within SMC. When applying the SMC
method to determine the buffer size, we randomly generate 10 0 0
replications  of  task  durations  for  each  project  network.  To  cal-
culate  P 1  and  P 2  via  simulation  for  all  methods,  we  also  ran-

Table 6
Decomposition results for random project networks.

Set

I 2

Average number of MBs

Average number of tasks per MB

1
2
3

0.25
0.50
0.75

15.5
24.8
72.97

9.71
6.08
2.07

domly generate 10 0 0 replications of task durations for each project
network.

6. Computational study

Section 6.1 discusses the results of the procedure PP and ﬁve
benchmarks applied to Project C201211. Section 6.2 discusses the
results  of  all  methods  applied  to  90  projects  with  random  data
generated by RanGen2.

6.1. Case study

For the Project C201211, Table 5 summarizes the results regard-
ing the four performance indicators described in Section 5.1 , and
different values of σ and conﬁdence levels of p.

The results in Table 5 provide the following observations:

• Our buffer sizing procedure PP generally provides smaller val-
ues of P 1 , indicating more accurate project makespan estimates,
than the benchmarks. As  p and σ increase, these differences
become greater. For p = 0 . 9 and σ = 0 . 5 , our procedure delivers
a value of 0.26, whereas all other methods give values around
1 and the SMC presents the worst number of 1.76.

• Regarding  P 2 ,  a  value  between  [0.6,0.9]  is  preferred,  as  dis-
cussed in Section 5.1 . For  p = 0 . 9 , procedure PP performs the
best  with  reasonable  values  of  P 2  ranging  from  0.77  to  0.89,
while all the other ﬁve methods produce values of P 2 that are

11

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Table 7
Comparative performance on projects with I 2 = 0 . 25 .

close  to  1,  which  indicates  overestimation  of  makespan.  This
advantage remains for p = 0 . 8 and σ ∈ { 0 . 1 , 0 . 2 , 0 . 3 } . For most
other scenarios, the six methods have similar performance. Fur-
thermore, the results show how the reliability measure P 2 , or
the  service  level,  varies  with  uncertainty  level  σ and  safety
margin level p regarding task durations. Speciﬁcally, the service
level increases as p increases when σ is ﬁxed and decreases as
σ increases when p is ﬁxed. Given a desired service level and
speciﬁed task uncertainty level, we can directly ﬁnd the appro-
priate conﬁdence level of task safety margins. For example, if
we want a service level around 0.75, i.e., 75%, given σ = 0 . 1 ,
our procedure achieves this goal with p = 0 . 8 .

• For P 3 , Table 5 shows that procedure PP gives the smallest value
for all scenarios of p and σ, indicating smaller feeding buffers
than other methods. Similarly, the signiﬁcant advantage of our
method PP is observed at p = 0 . 9 and σ = 0 . 5 , where our pro-
cedure delivers an average feeding buffer size of 2.44 and the
C&PM,  RSEM,  APD  and  SMC  procedures  deliver  much  larger
sizes of 9.55, 10.76, 14.30 and 18.13, respectively.

• For P 4 , the value of our procedure PP and Yu2013 is consistently
zero for all p and σ, indicating no issue of a challenged critical
chain. By contrast, the other benchmarks fail to avoid a chal-
lenged critical chain in most scenarios, as indicated by values
of one.

To  summarize,  our  procedure  provides  substantial  improve-
ments  in  P 1 , P 3  and  P 4  over  the  benchmark  methods  for  Project
C201211.  Because  the  decomposition  of  project  networks  poten-
tially leads to shorter feeding chains and smaller limits of feeding
buffers, our procedure directly leads to improvements in P 3 and P 4 .
Based on detailed analysis of the network structure and relations
between the buffers, the deﬁned project buffer further integrates
the safety margins of all minimal blocks of the project network,
which include the safety margins of the critical tasks and the re-
maining safety margins of feeding chains. As a result, our proce-
dure  ﬁnds  more  accurate  estimated  project  makespan  values,  as
indicated by P 1 . As for P 2 , given that a reasonable value should be

between 0.6 and 0.9, the proposed procedure outperforms others
for relatively high levels of p, such as 0.8 and 0.9, which fall in a
range that is representative of practice.

6.2. RanGen projects

Sections 6.2.1 and 6.2.2 provide decomposition and buffer sizing
results, respectively, for projects with data randomly generated by
RanGen2.

6.2.1. Decomposition

(cid:6)

(cid:6)

Network i

,  and

Table 6 summarizes the decomposition results for each set of
project  networks.  For  each  set,  the  average  number  of  minimal
blocks and the average number of tasks per minimal block are cal-
culated respectively by
NoMB (i )
NoN

NoT
,
NoN · NoMB (i )

Network i
where  NoMB( i )  is  the  number  of  minimal  blocks  for  network  i,
NoN ( = 30 ) is the number of networks within each set, and NoT
( = 150 )  is  the  number  of  tasks  in  each  network.  Dummy  tasks
are  not  included  in  this  calculation.  As  I 2  increases,  indicating
that the project network becomes closer to serial, we ﬁnd more
minimal blocks and the decomposition procedure works more ef-
fectively. Correspondingly, the average number of tasks per mini-
mal block decreases, which enables eﬃcient identiﬁcation of feed-
ing chains and calculation of feeding buffers within each minimal
block.

6.2.2. Buffer sizing

Tables 7–9 summarize the results of our procedure and the ﬁve
benchmarks on 90 randomly generated project networks. The in-
(cid:9)
(cid:9)
(cid:9)
3  are calculated as the average values of P 1 ,
1 , P
dicators P
2  and P
P 2 and P 3 , respectively, over 30 project networks within each sub-
set I 2 ∈ { 0 . 25 , 0 . 5 , 0 . 75 } that have the same serial/parallel indica-
(cid:9)
4 denotes the number of project networks with P 4 = 1 in
tor. Also, P

12

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Table 8
Comparative performance on projects with I 2 = 0 . 5 .

Table 9
Comparative performance on projects with I 2 = 0 . 75 .

each subset. We note that since the APD method does not consider
the conﬁdence level p, its results for buffer size and performance
indicators do not vary with p values when σ is ﬁxed within each
subset.

In general, the results of this computational study are consis-
tent with those in the case study in Section 6.1 , and demonstrate
that  our  buffer  sizing  procedure  has  superior  performance  over
the  selected  benchmarks  regarding  the  four  indicators.  As  indi-
(cid:9)
cated  by  smaller  P
1  values  in  Tables  7–9 ,  procedure  PP  delivers
more accurate project makespan estimates than the benchmarks
for most scenarios of p and σ . This advantage is sustained as the
serial/parallel network measure I 2 increases from 0.25 to 0.75. Typ-
(cid:9)
ically, the P
1 value of our method stays around 0.05, whereas the
other methods deliver several times larger values for high levels
of p and σ . For example, the SMC gives a value of 2.81 in the sce-

13

nario where p = 0 . 9 and σ = 0 . 5 for project networks with I 2 = 0 . 5
( Table 8 ).

(cid:9)
2 , reasonable values should be be-
For the reliability measure P
tween 0.6 and 0.9, as discussed in Section 5.1 . We observe that
procedure  PP  has  superior  performance  at  p = 0 . 9 .  More  specif-
ically,  for  project  networks  with  medium-to-high  serial/parallel
measures, i.e. I 2 ∈ { 0 . 5 , 0 . 75 } , the proposed procedure consistently
provides  reliability  values  within  the  range  of  [0.6,0.9],  whereas
other methods produce very high values that are close to 1.0, indi-
cating overestimation of project makespan. For most other scenar-
ios of p and σ, these methods show comparable performance.

(cid:9)
3 value provided by our procedure PP shows that
The smallest P
it delivers the smallest feeding buffers among all six methods, for
all scenarios of I 2 , p and σ . Consider a representative scenario of
p = 0 . 8 and σ = 0 . 3 for projects with I 2 = 0 . 5 . Our procedure de-

B. She, B. Chen and N.G. Hall

Table 10
Regression coeﬃcients for n, and p-values.

APD

C&PM

RSEM
RA (P 1 )  −0.0035, 4.09 e −20  −0.0026, 2.34 e −10  −0.0054, 5.13 e −12
−0.0010, 3.51 e −6
RA (P 3 )  −0.0027, 5.62 e −7
SMC
RA (P 1 )  −0.0025, 2.42 e −8
RA (P 3 )

Yu2013
−0.0038, 3.23 e −14
-9.57 e −4 , 1.95 e −11  −0.0012, −0.0010

−0.0017, 2.11 e −6

Table 11
One-way ANOVA p-values.

C&PM
2.28 e −30
1.38 e −12

RSEM
1.30 e −10
2.00 e −10

APD
4.11 e −15
4.75 e −11

SMC
1.58 e −13
6.67 e −20

Yu2013
2.50 e −22
5.36 e −6

RA (P 1 )
RA (P 3 )

livers an average feeding buffer size of 0.98, whereas the others
produce buffers with average size ranging from 1.41 to 16.43.

(cid:9)
4  again  show  that procedure  PP  and  Yu2013
The  results  for  P
both avoid the issue of a challenged critical chain for all 90 in-
stances, whereas the other benchmark methods do not.

(cid:9)
For our procedure, the reliability measure P

2 decreases as σ in-
creases given ﬁxed p, and decreases as p decreases given ﬁxed σ .
Similar  to  our  analysis  in  the  case  study,  the  results  give  infor-
mation on how the reliability measure, or the service level, varies
with levels of uncertainties and safety margins regarding task du-
rations. Given a desired service level and a speciﬁed uncertainty
level, we can ﬁnd the task safety margins that imply a chosen con-
ﬁdence level.

We  perform  an  additional  experiment  to  study  the  sensitiv-
ity  to  project  size  of  the  relative  advantage  of  our  procedure
over the ﬁve benchmarks as measured by P 1  and P 3 . We let n ∈
{ 30 , 60 , 90 , 120 , 150 }  and  generate  10  networks  with  I 2 = 0 . 5  for
each n . We set p = 0 . 8 , σ = 0 . 3 and simulate 10 0 0 times for each
network. The relative advantage (RA) of our procedure over each
benchmark i is calculated as follows:

RA i (P 1 ) =

P 1 ( PP ) − P 1 (i )
P 1 (i )

,  RA i (P 3 ) =

P 3 ( PP ) − P 3 (i )
.
P 3 (i )

For this experiment, the smaller the negative RA value, the greater
i (P 3 ) , re-
the advantage of our procedure. For each RA
gression analysis produces negative coeﬃcients on n with p-values
very  close  to  zero,  and  one-way  ANOVA  also  produces  p-values
very close to zero, as shown in Tables 10 and 11 . These results in-
dicate that the relative advantage of our procedure increases with
the project size n .

i (P 1 ) and RA

The 50 networks generated in the sensitivity analysis are fur-
ther  used  to  test  the  performance  of  the  buffer  sizing  methods
considering  different σ values  for  tasks  within  each  project,  for
which we randomly assign a σ value among { 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 }
to  every  task.  Also,  we  set  p = 0 . 8  and  simulate  10 0 0  times  for
each network. The results regarding four performance indicators as
well as sensitivity analysis are provided in Appendix H , showing
similar advantages of the proposed method against the ﬁve bench-
marks as discussed above.

In  summary,  the  proposed  procedure  shows  substantial  im-
provement in terms of P 1 , P 3 and P 4 . It delivers more accurate esti-
mated project makespans with smaller feeding buffers, and avoids
the issue of a challenged critical chain. For the reliability measure
P 2 , our procedure generally performs well for  p = 0 . 9 . This indi-
cates that our procedure has the best performance when safe task
durations are estimated at the 90%-conﬁdence level.

14

Omega 102 (2021) 102382

7. Concluding remarks

Because  of  the  large  economic  value  at  stake,  the  sizing  of
buffers is centrally important to CCPM. Despite extensive research,
previous approaches suffer from two signiﬁcant deﬁciencies, which
occur  at  the  planning  stage  of  projects:  erroneous  buffer  sizing
leads  to  inaccurate  estimation  of  project  makespan,  and  the  in-
sertion  of  feeding  buffers  overrides  the  critical  chain.  To  resolve
these  issues,  we  develop  a  buffer  sizing  procedure  that  decom-
poses  the  project  network  to  obtain  more  accurate  information
about  the  relative  lengths  of  critical  and  noncritical  chains,  and
about interactions between buffers, over complex network struc-
tures. Hence, the size of a feeding buffer is determined based on
uncertainties  of  all  associated  noncritical  chains  and  their  rela-
tions  with  the  critical  chain,  instead  of  only  the  uncertainty  of
the longest chain feeding it. Moreover, feeding buffers are sized to
keep the critical chain unchallenged, and the project buffer addi-
tionally incorporates remaining safety margins, by comparing feed-
ing  chains  with  their  parallel critical  counterparts.  Based  on  ex-
tensive  computational  testing  for  both  real  and  simulated  data,
our  procedure  provides  more  accurate  buffer  sizing  and  project
makespan  estimation,  as  well  as  smaller  feeding  buffers,  than
ﬁve widely used benchmark methods. Additional beneﬁts include
delayed  expenditure,  and  reduced  work-in-process,  rework,  and
multitasking.

Our  work  should  be  of  direct  value  to  project  management
companies, for several reasons. First, all the information required
for the network decomposition is immediately available in every
well documented project under our problem setting. Second, the
algorithmic steps required can easily be implemented as an add-on
to commercial project planning software, such as Microsoft Project.
Third, the elimination of the issue of challenging the critical chain
simpliﬁes  project  planning  and  reduces  replanning.  Fourth,  the
ﬂexibility  in  using  safety  margins  enables  a  project  company  to
adjust its service level, in order to take into account strategic is-
sues that frequently inﬂuence project selection and prioritization.
Fifth, our buffer sizing procedure enables signiﬁcantly more accu-
rate and robust estimation of project makespan than earlier meth-
ods, thereby helping project companies to avoid the problems of
underestimation and overestimation, and their signiﬁcant costs or
opportunity costs. Sixth, due to the enhancements of CCPM pro-
vided  by  our  procedure,  the  choice  that  project  companies  face
between  using  the  traditional  and  CCPM  planning may  be  clari-
ﬁed. Overall, we hope that the following comment will be help-
ful to project companies: our work enables signiﬁcant reduction
in buffers relative to other methods, but because the buffers we
design are more accurately sized, the result is an improvement in
project estimation.

Several problems remain open for future research. First, since
our buffer sizing procedure depends on project network structure,
it  would  be  valuable  to  test  it  on  project  management  applica-
tions with particular structures; an example would be assembly-
type projects with many concurrent tasks early in the project but
fewer later. Second, a widely used response to routine delays in
project execution is fast tracking, meaning the concurrent process-
ing of tasks that have a formal precedence relationship. It would
be valuable to study how the need to allow for this possibility dur-
ing execution can be incorporated into planning stage buffer-sizing
decisions using network decomposition. Third, the more accurate
planning of buffers that our procedure enables allows for the pos-
sibility of controllably running more tasks concurrently, which may
improve the effectiveness of resource allocations for project com-
panies. Finally, since many companies share their resources across
concurrent  projects,  we  recommend  extension  of  our  buffer  siz-
ing procedure to the planning of multiple projects that share re-
sources.

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

CRediT authorship contribution statement

Appendix C. Heuristic to solve RCPSP

Bingling  She:  Conceptualization,  Methodology,  Software,  Val-
idation,  Formal  analysis,  Investigation,  Resources,  Data  curation,
Writing  -  original  draft,  Writing  -  review  &  editing,  Visualiza-
tion,  Funding  acquisition.  Bo  Chen:  Conceptualization,  Method-
ology,  Validation,  Formal  analysis,  Investigation,  Resources,  Data
curation,  Writing  -  review  &  editing,  Visualization,  Supervision,
Project administration, Funding acquisition. Nicholas G. Hall: Con-
ceptualization, Methodology, Validation, Formal analysis, Investiga-
tion, Resources, Data curation, Writing - review & editing, Visual-
ization, Funding acquisition.

The heuristic starts from a critical-path-based schedule, and fo-
cuses on breaking the resource contentions by introducing prece-
dence relations between tasks. Given an acyclic task-on-node net-
work PN (V, E) , for any task i ∈ V, let IP (i ) and IS (i ) denote the set
of its immediate predecessors and the set of its immediate succes-
sors, respectively, and let EST (i ) , LST (i ) and TF (i ) denote its earli-
est start time, latest start time and total ﬂoat (or total slack), re-
spectively.

Step 1. For every task i ∈ V, based on E compute IP (i ) , IS (i ) ,

EST (i ) , LST (i ) and TF (i ) . Let t = LST (n ) .

Acknowledgements

This  research  is  supported  in  part  by  the  China  Scholarship
Council, to the ﬁrst author; and in part by the National Natural Sci-
ence Foundation of China under Grant 71732003 and by the Berry
Professorship at the Fisher College of Business, The Ohio State Uni-
versity, to the third author.

Appendix A. Acronyms

We summarize in Table A.1 the acronyms used in the paper.

Table A.1
Abbreviations.

Acronym

Explanation

BSM
BTI
CCP
CCPM
C&PM
CTI
EST
EFC
EFT
FB
FC
FCSM
FT
LFT
LST
PB
PN
RCPSP

RSEM
RSM
SM
ST

Block Safety Margin
Block Time Interval
Critical Counterpart
Critical Chain Project Management
Cut-and-Paste Method
Critical Time Interval
Earliest Start Time
Effective Feeding Chain
Earliest Finish Time
Feeding Buffer
Feeding Chain
Feeding Chain Safety Margin
Finish Time (Critical Task)
Latest Finish Time
Latest Start Time
Project Buffer
Project Network
Resource Constrained Project Scheduling
Problem
Root Square Error Method
Remaining Safety Margin
Safety Margin
Start Time (Critical Task)

Appendix B. The model of RCPSP

i is the decision variable for the start
In the following model, s
(cid:7)
time of each task; T max =
i denotes an upper bound on the
i ∈ V d
v
duration  of  the  critical  chain,  since  a  project  can  be  scheduled
within the time period of [0 , T max ] [19] ; and the binary variable
it indicates whether or not task v
x
(RCPSP)  min  T

i is active in time period t.

s.t.

s i + d i ≤ T ,  ∀ v i ∈ V,
s i + d i ≤ s j ,  ∀ (v i , v j ) ∈ E,
(cid:7)
k ,  ∀ k ∈ R,
ik · x it ≤ r
i ∈ V r
v
∀ t ∈ { 1 , . . . , T max + 1 } ,
s i ≥ 0 ,  ∀ v i ∈ V,
(cid:15)
x it =
∀ v i ∈ V,  ∀ t ∈ { 1 , . . . , T max + 1 }

1 ,  if s i ≤ t − 1 < s i + d i ,
0 ,  otherwise.

Step 2. [Identify the last resource conﬂict in the network of late
ﬁnish times.] Compute the active set AS (t) in time period
t:
AS (t) = { i ∈ V :  LST (i ) ≤ t − 1 < LST (i ) + d(i ) } ,
ik − r

k , for k ∈ R .
and then the resource residuals R
k ≤ 0 for all k ∈ R, then set t := t − 1 ; otherwise, go to
If R
Step 3. If t > 0 , then return to the start of Step 2; otherwise,
stop.

i ∈ AS r

k =

(cid:7)

Step  3.  [Find the  resource conﬂict  sets in  time  period t.]  For
k > 0 , compute RCS
ik >
k , the number of tasks with zero total ﬂoat

k (t) = { i ∈ AS (t) :  r

any k ∈ R with R
0 } , and calculate l
k (t) .
in RCS

Step 4. [Deal with resource conﬂict sets RCS

k (t) in ascending
k .] For all relevant k ∈ R identiﬁed in Step 3, add
order of l
a new precedence relation between two speciﬁed tasks in
k (t) with the smallest EST( i )
RCS
and  the  largest  LST( j),  i (cid:14) = j,  set  E := E ∪ { (i, j) } ,  IS (i ) :=
IS (i ) ∪ { j } , IP ( j ) := IP ( j) ∪ { i } . For tasks with the same EST
or LST, choose the task with smaller duration. Go to Step 1.

k (t) : ﬁnd the tasks i, j ∈ RCS

We use the critical path procedure on the extended project net-
work derived from the arc set E output by the above heuristic to
identify the critical chain and the baseline schedule of late start
times.

Appendix D. Data of extended project network C201211

Table D.1
Data of extended network of project C201211.

Task label

Mean duration
d

Immediate
successors

Safety margin
( σ = 0 . 3 , p =
0 . 8 )

1
2
3
4
5
6
7
8
9
10
11
12
13
14

0
12
11
6
17
14
6
10
4
2
7
6
5
0

2,3,4
5,6
5,6
5,6
7,8
7,8
9,10,11
9,10,11
12,13
12,13
12
14
14

0
2.77
2.54
1.38
3.92
3.23
1.38
2.31
0.92
0.46
1.61
1.38
1.15
0

Appendix E. Time complexity of algorithm MB

(cid:2)
Proposition  2. Algorithm  MB  ﬁnds  the  minimal  blocks  of  network
PN (V, (cid:4) E ) in O

(cid:3)
n 2

time.

15

B. She, B. Chen and N.G. Hall

Omega 102 (2021) 102382

Proof. Given a critical chain, Step (1) identiﬁes the smallest pos-
sible initial time intervals. Steps (1)–(3) ensure that the conditions
of a block are satisﬁed and the generated BTIs cannot be divided
without violating these conditions. Hence, all minimal blocks are
found by construction. Regarding the time complexity, the Initia-
tion step ﬁnds a longest path in an acyclic network, which requires
O (n 2 )  time.  Step  (1)  requires  O ( n ) time  for  each  task.  Steps  (2)
and (3) merge O ( n ) time intervals. Each such merger reduces the
number  of  remaining  time  intervals  by  one,  and  requires  O (n )
(cid:3)
(cid:2)
n 2
time to merge the related tasks. Hence, these steps require O
(cid:3)
(cid:2)
time. Therefore, the overall time requirement of the algorithm is
n 2
.  (cid:2)
O

Appendix F. Time complexity of algorithm BSM

Proposition 3. The  time  complexity  of  Algorithm  BSM  is  O ( #(B ) ) ,
where #(B ) denotes the number of effective feeding chains in block B .

Proof. The  main  operation  in  the  procedure  is  to  calculate  the
maximum  values  as  described  in  Steps  (1)–(3),  and  the  number
of max {·} operations is equal to the number of effective feeding
chains.  (cid:2)

Appendix G. Time complexity of the buffer sizing procedure

Proposition  4. For  a  project  PN (V, E) ,  the  time  complexity  of  our
(cid:2)
buffer sizing procedure is O

(cid:3)
T max n 2 log n + #( PN ) + L (#( PN ) , n )
.

(cid:7)
n
i =1 d

Proof. Let T max =
i . In CCPM, since each task requires one
resource in R, we have m ≤ n . Hence, the time required by Heu0
(cid:3)
(cid:2)
T max n 2 log n
.
to  solve  RCPSP,  as  described  in  Appendix  C ,  is  O
(cid:3)
(cid:2)
From  Proposition  2 ,  the  time  required  for  the  block  decomposi-
n 2
tion procedure is O
. The resulting number of minimal blocks
is  O ( n ) .  Within  the  project,  the  number  of  precedence  rela-
(cid:3)
(cid:2)
n 2
,  and  the  number  of  feeding  buffers  is  O ( n ) .
tionships  is  O
Given  a  critical  chain,  the  number  of  effective  feeding  chains  is

O ( #( PN ) ) ,  which  is  the  sum  of  #(B ) s  of  all  blocks  B .  For  all
(cid:3)
(cid:2)
minimal  blocks,  the  time  required  for  sizing  the  feeding  buffers
n 2 + #( PN ) + L (#( PN ) , n )
. This includes the time of depth-
is O
ﬁrst  search  on  auxiliary  graphs,  ﬁnding  and  calculating  feeding
chain  safety  margins,  and  solving  the  linear  programs  to  calcu-
late  upper  limits  on  feeding  buffers.  The  time  required  for  cal-
culating block safety margins is O ( #( PN ) ) . Finally, the computa-
tion  of  the  project  buffer  in  (6)  requires  O (n )  time.  Therefore,
(cid:3)
(cid:2)
the  overall  time  requirement  of  our  buffer  sizing  procedure  is
T max n 2 log n + #( PN ) + L (#( PN ) , n )
.  (cid:2)
O

Appendix H. Results of an experiment on varied standard
deviation

Table  H.1  summarises  the  average  performance  measures  for
each project size n = 30 , 60, 90, 120 and 150. Tables H.2 and H.3

Table H.2
Varied σ : regression coeﬃcients for n, and p-values.

C&PM

RSEM

RA (P 1 )  −0.0037, 1.06 e −19  −0.0024, 5.64 e −9
−0.0017, 5.28 e −6
RA (P 3 )  −0.0027, 1.22 e −6
Yu2013
SMC
RA (P 1 )  −0.0027, 3.13 e −8
−0.0037, 1.21 e −13
RA (P 3 )  −8.75 e −4 , 1.43 e −9  −0.0011, −0.0032

APD
−0.0057, 8.18 e −13
−0.0010, 4.82 e −6

Table H.3
Varied σ : one-way ANOVA p-values.

C&PM
5.58 e −27
3.09 e −10

RSEM
3.37 e −8
2.31 e −8

APD
1.24 e −17
1.43 e −8

SMC
1.86 e −14
8.46 e −15

Yu2013
2.15 e −18
1.23 e −4

RA (P 1 )
RA (P 3 )

provide the sensitivity analysis results regarding regression coeﬃ-
cients (with p-values) and One-way ANOVA p-values, respectively.

Table H.1
Varied σ : comparative performance measures.

16

B. She, B. Chen and N.G. Hall

References

[1] Ashtiani B , Jalali GR , Aryanezhad MB , Makui A . A new approach for buffer siz-
ing in critical chain scheduling. In: IEEE international conference on industrial
engineering and engineering management; 2007. p. 1037–41 .

[2] Batselier J , Vanhoucke M . Construction and evaluation framework for a real-life

project database. Int J Proj Manag 2015;33(3):697–710 .

[3] Bernstein D , Rodeh M , Gertner I . On the complexity of scheduling problems
for parallel/pipelined machines. IEEE Trans Comput 1989;38(9):1308–13 .
[4] Bie  L ,  Cui  N ,  Zhang  X .  Buffer  sizing  approach  with  dependence  as-
sumption  between  activities  in  critical  chain  scheduling.  Int  J  Prod  Res
2012;50(24):7343–56 .

[5] Cormen TH , Leiserson CE , Rivest RL . Introduction to algorithms. 3rd ed. MIT

Press; 2009 .

[6] Demeulemeester E , Herroelen W . Project scheduling: a research handbook.

Kluwer Academic Publishers; 2002 .

[7] Demeulemeester E , Vanhoucke M , Herroelen W . RanGen: a random network

generator for activity-on-the-node networks. J Sched 2003;6:17–38 .

[8] Fallah M , Ashtiani B , Aryanezhad MB . Critical chain project scheduling: Utiliz-
ing uncertainty for buffer sizing. Int J Res Rev Appl Sci 2010;3(3):280–9 .
[9] Gao P , Feng J , Wang H . Grey critical chain project scheduling and its applica-

tion. Can Soc Sci 2007;3(3):35–42 .

[10] Ghoddousi P , Ansari R , Makui A . A risk-oriented buffer allocation model based
on critical chain project management. KSCE J Civ Eng 2017;21(5):1536–48 .

[11] Goldratt EM . Critical chain. USA: The North River Press; 1997 .
[12] Hall NG. Research and teaching opportunities in project management. In: Tu-
torials in operations research: optimization challenges in complex, networked
and risky systems. INFORMS; 2016. p. 329–88 . https://doi.org/10.1287/educ.
2016.0146

[13] Herroelen W , Leus R . On the merits and pitfalls of critical chain scheduling. J

Oper Manag 2001;19:559–77 .

[14] Herroelen W , Leus R , Demeulemeester E . Critical chain project scheduling - do

not oversimplify. Proj Manag J 2002;33(4):46–60 .

[15] Hoel K , Taylor SG . Quantifying buffers for project schedules. Prod Invent Manag

J 1999;40(2):43–7 .

[16] Hu  X ,  Cui  N ,  Demeulemeester  E .  Effective  expediting  to  improve  project
due date and cost performance through buffer management. Int J Prod Res
2015;53(5):1460–71 .

[17] Kokoskie G . A comparison of critical chain project management (CCPM) buffer

sizing techniques. Fairfax: George Mason University; 2001 .

[18] Kolisch R , Padman R . An integrated survey of deterministic project scheduling.

Omega 2001;29:249–72 .

[19] Lawler EL . Optimal sequencing of a single machine subject to precedence con-

straints. Manag Sci 1973;19(5):544–6 .

[20] Leach L . Schedule and cost buffer sizing: how to account for the bias between

project performance and your model. Proj Manag J 2003;34(2):34–47 .

[21] Leach LP . Critical chain project management improves project performance.

Proj Manag 1999;30(2):39–51 .

[22] Leach LP . Critical chain project management. 3rd ed. USA: The Artech House

Publishers; 2014 .

[23] Long LD , Ohsato A . Fuzzy critical chain method for project scheduling under
resource constraints and uncertainty. Int J Proj Manag 2008;26:688–98 .
[24] Ma G , Hao K , Xiao Y , Zhu T . Critical chain design structure matrix method
for construction project scheduling under rework scenarios. Math Probl Eng
2019:1–14 .

[25] Ma G , Jiang Y . Improved fuzzy critical chain buffer setting method. Int Conf Inf

Manag Innov Manag Ind Eng (ICIII) 2012;1:240–3 .

[26] Ma  G ,  Wang  A ,  Li  N ,  Gu  L .  Improved  critical  chain  project  manage-
ment framework for scheduling construction projects. J Constr Eng Manag
2014;140(12):1–12 .

[27] Newbold RC . Project management in the fast lane – applying the theory of

constraints. USA: CRC Press; 1998 .

Omega 102 (2021) 102382

[28] OR&S. Operations Research and Scheduling Research Group - RanGen. http:
//www.projectmanagement.ugent.be/research/data/RanGen ;  2019b.  Last  ac-
cessed 30 Nov 2020.

[29] OR&S. Operations Research and Scheduling Research Group - Real data. http:
//www.projectmanagement.ugent.be/research/data/realdata ;  2019a.  Last  ac-
cessed on 30 Nov 2020.

[30] Patrick  F .  Critical  chain  scheduling  and  buffer  management.  Pennsylvania:

Project Management Institute; 1998 .

[31] Peng W , Huang M . A critical chain project scheduling method based on a dif-

ferential evolution algorithm. Int J Prod Res 2014;52(13):3940–9 .

[32] PMI . A guide to the project management body of knowledge. 5th ed. USA:

Project Management Institute; 2013 .

[33] Raz T , Barnes R , Dvir D . A critical look at critical chain project management.

Proj Manag J 2003;34(4):24–32 .

[34] Shi Q , Gong T . An improved project buffer sizing approach to critical chain
management  under  resources  constraints  and  fuzzy  uncertainty.  In:  Inter-
national conference on artiﬁcial intelligence and computational intelligence;
2009. p. 486–90 .

[35] Tenera AB . Critical chain buffer sizing: a comparative study. In: 2008 PMI
research  conference:  deﬁning  the  future  of  project  management.  Warsaw,
Poland: PMI; 2008. p. 1–14 .

[36] Trietsch D . The effect of systemic errors on optimal project buffers. Int J Proj

Manag 2005;23(4):267–74 .

[37] Trietsch  D .  Optimal  feeding  buffers  for  projects  or  batch  supply  chains
by  an  exact  generalization  of  the  newsvendor  result.  Int  J  Prod  Res
2006;44(4):627–37 .

[38] Tukel OI , Rom WO , Eksioglu SD . An investigation of buffer sizing techniques in

critical chain scheduling. Eur J Oper Res 2006;172:401–16 .

[39] Vanhoucke M . Using activity sensitivity and network topology information to

monitor project time performance. Omega 2010;38:359–70 .

[40] Vanhoucke M . On the dynamic use of project performance and schedule risk

information during project tracking. Omega 2011;39:416–26 .

[41] Vanhoucke  M .  Project  management  with  dynamic  scheduling.  2nd  ed.

Springer; 2012 .

[42] Vanhoucke M , Coelho J , Batselier J . An overview of project data for integrated

project management and control. J Mod Proj Manag 2016;3(3):6–21 .

[43] Vanhoucke M , Coelho J , Debels D , Maenhout B , Tavares L . An evaluation of the
adequacy of project network generators with systematically sampled networks.
Eur J Oper Res 2008;187(2):511–24 .

[44] Xie XM , Guang Y , Chuang L . Software development projects IRSE buffer set-
tings and simulation based on critical chain. J China Univ Posts Telecommun
2010;17:100–6 .

[45] Yu J , Xu Z , Hu C . Buffer sizing approach in critical chain project management
under multiresource constraints. In: Proceedings of 2013 6th international con-
ference on information management, innovation management and industrial
engineering (ICIII), 3. IEEE; 2013. p. 71–5 .

[46] Zarghami S, Gunawan I, Zubielqui G, Baroudi B. Incorporation of resource relia-
bility into critical chain project management buffer sizing. Int J Prod Res 2019 .
https://doi.org/10.1080/00207543.2019.1667041

[47] Zhang J , Li Y , Wang R . An assembly task scheduling method for aircraft devel-
opment project based on critical chain. Manag Serv Sci 20 09;20 09:1–4 .
[48] Zhang J , Song X , Chen H , Shi R . Determination of critical chain project buffer
based on information ﬂow interactions. J Oper Res Soc 2016b;67:1146–57 .
[49] Zhang J , Song X , Díaz E . Buffer sizing of critical chain based on attribute opti-

mization. Concurr Eng 2014;22(3):253–64 .

[50] Zhang J , Song X , Díaz E . Project buffer sizing of a critical chain based on com-

prehensive resource tightness. Eur J Oper Res 2016a;248(1):174–82 .

[51] Zhang J , Song X , Díaz E . Critical chain project buffer sizing based on resource

constraints. Int J Prod Res 2017;55(3):671–83 .

[52] Zhao W, Hall NG, Liu Z. Project evaluation and selection with task failures.
Prod Oper Manag 2020;29(2):428–46 . https://doi.org/10.1111/poms.13107
[53] Zhao Y , Cui N , Tian W . A two-stage approach for the critical chain project

rescheduling. Ann Oper Res 2019:1–29 .

17

