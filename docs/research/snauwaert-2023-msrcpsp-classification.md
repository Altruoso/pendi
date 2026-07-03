European Journal of Operational Research 307 (2023) 1–19

Contents lists available at ScienceDirect

European  Journal  of  Operational  Research

journal homepage: www.elsevier.com/locate/ejor

Invited Review

A  classiﬁcation  and  new  benchmark  instances  for  the  multi-skilled
resource-constrained  project  scheduling  problem

Jakob Snauwaert a , Mario Vanhoucke a , b , c , ∗
a
Faculty of Economics and Business Administration, Ghent University, Tweekerkenstraat 2, Ghent 90 0 0, Belgium
b
Operations and Technology Management Centre, Vlerick Business School, Reep 1, Ghent 90 0 0, Belgium
c
UCL School of Management, University College London, 1 Canada Square, London E14 5AA, UK

a r t i c l e

i n f o

a b s t r a c t

Article history:
Received 31 May 2021
Accepted 30 May 2022
Available online 8 June 2022

Keywords:
Project scheduling
Resource-constrained scheduling
Skills

This paper studies and analyses the multi-skilled resource-constrained project scheduling problem (MSR-
CPSP). We present a new classiﬁcation scheme based on an existing classiﬁcation scheme for project
scheduling problems. This allows researchers to classify all multi-skilled project scheduling problems and
its extensions. Furthermore, we propose a new data generation procedure for the MSRCPSP and introduce
multiple artiﬁcial datasets for varying research purposes. The new datasets are generated based on new
multi-skilled resource parameters and are compared to existing benchmark datasets in the literature. A
set of 7 empirical multi-skilled project instances from software and railway construction companies are
collected in order to validate the quality of the artiﬁcial datasets. Solutions are obtained through a genetic
algorithm and by solving a mixed-integer linear programming formulation with CPLEX 12.6. The hardness
of the multi-skilled project instances is investigated in the computational experiments. An experimental
analysis studies the impact of skill availability, workforce size and multi-skilling on the makespan of the
project.

© 2022 The Author(s). Published by Elsevier B.V.
This is an open access article under the CC BY-NC-ND license
( http://creativecommons.org/licenses/by-nc-nd/4.0/ )

1. Introduction

For  many  decades,  research  on  resource-constrained  project
scheduling has been prevalent in academic literature. Most notably,
the resource-constrained project scheduling problem (RCPSP) has
been  studied  extensively,  leading  to  an  assembly  of  papers  that
propose various optimisation procedures and insightful contribu-
tions. The objective of the RCPSP is to minimise a cost or makespan
objective  subject  to  activity  precedence  relations  and  scarce  re-
sources.  More  speciﬁcally,  tasks  are  appointed  a  start  and  ﬁnish
time and resources are assigned to these tasks in order to create a
feasible project schedule that adheres to the precedence relations
and the limited resource capacity. There exist many variants of the
RCPSP which have received increased consideration in the last few
years ( Hartmann & Briskorn, 2010; 2021 ).

This  paper  studies  a  problem  that  has  been  recurrent  in  re-
cent project scheduling literature, namely the RCPSP with multi-

∗ Corresponding author at: Faculty of Economics and Business Administration,

Ghent University, Tweekerkenstraat 2, 90 0 0 Ghent, Belgium.

E-mail

addresses:
mario.vanhoucke@ugent.be (M. Vanhoucke) .

jakob.snauwaert@ugent.be

(J.

Snauwaert),

skilled resources. Since the multi-skilled resource-constrained project
scheduling problem , abbreviated as MSRCPSP, is a generalisation of
the RCPSP, we know that it is NP-hard ( Blazewicz, Lenstra, & Kan,
1983 ). In the MSRCPSP, activities require skills to be executed and
the  multi-skilled  resources  possess  these  skills.  In  this  problem,
the  projects,  most  commonly,  deal  with  human  resources.  Each
individual  resource  masters  a  particular  set  of  skills,  which  can
be  applied  to  the  activities  that  require  a  mastered  skill.  Con-
sequently,  multi-skilled  resources  can  not  be  assigned  to  all  ac-
tivities  of  the  project.  The  precedence  relations  of  the  activities
are  not  affected  by  the  introduction  of  the  skills.  Furthermore,
multi-skilled  resources  have  been  utilised  in  a  multitude  of  dif-
ferent  sectors,  such  as  the  IT  sector  ( Chen,  Liang,  Gu,  &  Leung,
2017; Chen, Liang, Gu, & Zhao, 2020 ), research and development
( Certa, Enea, Galante, & Manuela La Fata, 2009 ), service organisa-
tions ( Valls, Pérez, & Quintanilla, 2009 ), telecommunications ( Fırat
& Hurkens, 2012 ), the construction sector ( Liu & Wang, 2012 ), con-
sulting  ( Correia,  Lampreia-Lourenço,  &  Saldanha-da  Gama,  2012 ),
health care ( Othman, Hammadi, & Quilliot, 2015 ) and nuclear re-
search facilities ( Polo-Mejía, Artigues, Lopez, & Basini, 2019 ).

This  paper  is  organised  as  follows.  In  Section  2 ,  we  pro-
vide  an  elaborate  description  of  the  problem,  together  with  an

https://doi.org/10.1016/j.ejor.2022.05.049
0377-2217/© 2022 The Author(s). Published by Elsevier B.V. This is an open access article under the CC BY-NC-ND license
( http://creativecommons.org/licenses/by-nc-nd/4.0/ )

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

example and a mixed-integer linear programming formulation. A
classiﬁcation scheme for multi-skilled project scheduling problems
and extensions is given in Section 3 . Related literature is presented
in Section 4 . Section 5 describes a data generation procedure for
the MSRCPSP. The computational experiments and some manage-
rial insights are discussed in Section 6 .

2. Problem description

The multi-skilled resource-constrained project scheduling prob-
lem  (MSRCPSP)  can  be  represented  by  a  topologically  ordered
acyclic  activity-on-the-node  network  G = (N, A ) ,  where  N ( =
{ 1 , . . . , | N|} ) is the set of nodes in the graph that stand for the ac-
tivities in the project. In total, | N| activities are considered, consist-
ing of the dummy start node, end node and | N| − 2 project activ-
ities. The dummy nodes have a duration of zero and no resource
or skill usage. Each activity i has a processing time p
i that is pre-
deﬁned and can not be pre-empted. A is the set of arcs that rep-
resent the ﬁnish-start precedence relations between the activities
in the project with a time-lag of zero. The renewable multi-skilled
project workforce that will execute the activities is speciﬁed by the
resource set R , with R = { 1 , . . . , | R |} . The skills of the multi-skilled
resources are deﬁned by the skill set S, with S = { 1 , . . . , | S|} . We
assume  in  this  problem  that  the  workforce  consists  of  homoge-
neous  resources,  meaning  that  the  eﬃciency  is  equal  for  all  re-
sources. However, the mastered skills of the resources, also called
the categorical skills, can vary across the workforce. The categorical
skills are represented by the skill distribution b
j,k , which is equal
to 1 if resource k masters skill  j and 0 otherwise. The number of
skills that a resource k masters ( =
j,k ) is called the breadth
of the resource. To create a feasible baseline schedule with start
i , each activity i ∈ N \ { 1 , | N|} requires
times s
i, j resources for one or more skills  j ∈ S to be executed. These re-
r
quirements are called the skill requirements. Each resource k ∈ R
can only perform one skill per activity i and is disjunctive, mean-
ing  that  a  resource  k  is not able to work  on two activities at
the same time. The objective is to minimize the makespan, calcu-
lated by the ﬁnish time of the ﬁnal activity. All the data in the
MSRCPSP  studied  in  this  paper  is  assumed  to  be  deterministic,
and hence, no stochastic features have been incorporated in our
models.

i  and ﬁnish times  f

j b

(cid:2)

2.1. Example of the MSRCPSP

Fig. 1 displays a complete example of the MSRCPSP. The activ-
ities and their precedence relations are shown in the network on
the top left. The activity characteristics show the skill requirements
for both skills and the processing times of all 5 activities. For ex-
ample, activity 1 requires 1 resource with skill 1 and 2 resources
with skill 2. The resource characteristics show how the skills are
distributed over the 4 resources. Resource 1 is multi-skilled, while
the other 3 resources each master 1 skill. Below that, the optimal
schedule and an optimal assignment are presented. We start the
project off by scheduling activity 1 and 2 in parallel. Resources 1
and 2 perform skill 2 and resource 3 performs skill 1 in activity
1. Resource 4 performs skill 1 in activity 2. Important to realise is
that if resource 1 would be assigned to activity 2, then activity 1
and 2 can not be scheduled in parallel because the required skills
are not available. Once activity 1 ﬁnishes at t = 5 , activity 3 and
4 can be started in parallel. Resources 2 and 3 are assigned to ac-
tivity 3 and resource 1 to activity 4. At t = 10 activity 2 and 3 are
ﬁnished and activity 5 is started by resources 2 and 4. The project
is ﬁnalised when activities 4 and 5 ﬁnish at t = 15 .

2

2.2. MSRCPSP vs. RCPSP

(cid:2)

(cid:2)

j b

j b

As can be seen from the example, there are quite a few differ-
ences between the RCPSP and the MSRCPSP. The most prominent
difference is that the requirement for resources is now expressed
as a requirement for skills. Hence, in the MSRCPSP, there is an in-
direct demand for resources that is conveyed through skills. This
becomes even more clear when we consider two special cases of
the MSRCPSP. If the number of mastered skills for all resources,
j,k = 1 ), the MSRCPSP is equivalent
or breadth, is equal to 1 (
to  the  RCPSP  with  | S|  resource  types.  Similarly,  if  all  resources
j,k = | S| ),  the  MSRCPSP  is  reduced  to
k ∈ R  master  all  skills  (
the RCPSP. In these two special cases of the MSRCPSP, the indirect
demand of resources through skills can be ignored, and therefore
they can be represented as the RCPSP. The resource demand in the
RCPSP can be represented by r
i,k , which is the number of resources
that are required of type k by activity i . An activity i in the MSR-
i, j resources which master skill  j. If and only if the
CPSP requires r
resource k masters the required skill  j can it work on the activity
i . Since multi-skilled resources can master multiple required skills,
we have to deﬁne multi-skilled constraints that specify that a re-
source k can only perform 1 skill j in an activity i , even if he mas-
ters multiple required skills that can be utilised in activity i . The
RCPSP  deals  with  resource  scarceness,  while  the  MSRCPSP  deals
with both resource scarceness and skill scarceness. This stems from
the  fact  that  an  activity  in  the  MSRCPSP  requires  skills  as  well
as resources. On the one hand, there might be enough resources
to perform the activity, however they do not master the right set
of skills.  In this case, the skill scarceness causes an infeasibility.
On the other hand, the multi-skilled workforce might have the re-
quired set of skills to perform the activity, however there are not
enough resources in the workforce. This can be due to the fact that
1 resource masters 2 skills that are required to feasibly execute the
activity. Therefore, the resource scarceness causes an infeasibility.
The example in Fig. 2 below displays that if there are enough re-
sources available for the total requirement (
i, j ) of an activity
i , it does not imply that the activity can be ﬁnished. Fig. 2 shows
the skill requirements r
j,k of an infeasible
instance. Activity 1 requires 1 resource for every skill  j ∈ { 1 , 2 , 3 }
and activity 2 only requires skill 3. From the b
j,k -matrix, we can
see that resource 1 is multi-skilled and masters skills 1 and 2. Re-
sources  2  and  3  are  both  single-skilled  and  master  skill  3.  This
instance is infeasible because it is not possible to execute every
activity i while ensuring that every resource k only performs one
skill  per  activity  i .  In  this  example,  activity  1  can  not  be  exe-
cuted since skill 1 and 2 are mastered by the same resource, i.e.
resource 1.

i, j and skill distribution b

j r

(cid:2)

Each  resource  k  possesses  an  integer  amount  of  categorical
skills  from  set  S.  The  categorical  skills  of  the  resources  are  as-
sumed to be static and do not change over time. The more skills
the resource k masters, the more ﬂexible it is. The ﬂexibility of a
resource is measured by its number of assignment possibilities to
activities in the project. Usually, there are three sets of resources
in a multi-skilled workforce. The ﬁrst set are the single-skilled re-
j,k = 1 ).  These
sources  R s ,  which  only  master  a  single  skill  (
are the least ﬂexible resources. Second, the completely-skilled re-
j,k = | S| ). These
sources R c can perform all skills in the set S (
resources  can  be  assigned  to  all  skills  and  all  activities  in  the
project.  Finally,  the  multi-skilled  resources  R m  are  the  resources
j,k ∈ { 2 , . . . , | S| − 1 } ).
that master from 2 up to | S| − 1 skills (
The union of these 3 sets leads to the set of resources, R s ∪ R m ∪
R c = R .  Importantly,  the  value  of  a  resource  k  in  a  project  does
not necessarily coincide with the number of skills it masters. In-
stead,  the  value  of  a  mastered  skill  depends  on  the  availability
of  that  skill  in  the  workforce  and  the  skill  requirements  in  the
project.

j b

j b

j b

(cid:2)

(cid:2)

(cid:2)

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 1.  Example of the MSRCPSP.

Table 1
Mathematical model details.

Parameters

Sets

Decision Variables

r i, j
Prec i,i (cid:5)
p i
b
j,k
N
N ∗
R
S
x
i, j,k
z i,i (cid:5)
s i

, 0, otherwise

Number of resources required with skill j by activity i
1, if activity i precedes activity i (cid:5)
Standard processing time of activity i
1, if resource k masters skill j, 0, otherwise
Set of activities
Set of project activities ( = N \ { 1 , | N|} )
Set of resources
Set of skills
1, if resource k is assigned to skill j of activity i , 0, otherwise
1, if activity i is ﬁnished before activity i (cid:5)
starts, 0, otherwise
Start time of activity i

i, j,k ≤ b
x

j,k

∀ i ∈ N, j ∈ S, k ∈ R

Fig. 2.  Example of an infeasible instance.

s i ≥ 0

∀ i ∈ N

2.3. Mathematical formulation ( Table 1 )

z i,i (cid:5) ∈ { 0 , 1 }

∀ i, i

(cid:5)
(cid:5) ∈ N : i < i

(7)

(8)

(9)

Min

s | N|

s.t.

(cid:3)

i, j,k = r i, j
x

k ∈ R

∀ i ∈ N

∗, j ∈ S

s i + p i − M(1 − z i,i (cid:5) )(1 − P rec i,i (cid:5) ) ≤ s i (cid:5)

∀ i, i

(cid:5) ∈ N

(cid:3)

i, j,k ≤ 1
x

j∈ S

z i,i (cid:5) + z i (cid:5) ,i ≤ 1

∀ i ∈ N

∗, k ∈ R

∀ i, i

(cid:5)
(cid:5) ∈ N : i < i

(cid:3)

(cid:3)

i, j,k +
x

i (cid:5) , j,k ≤ 1 + z i,i (cid:5) + z i (cid:5) ,i  ∀ i, i
x

(cid:5) ∈ N : i < i

(cid:5) , k ∈ R

j∈ S

j∈ S

i, j,k ∈ { 0 , 1 }
x

∀ i ∈ N, j ∈ S, k ∈ R

(10)

The start time of the dummy end note s | N| is minimized in the
objective function (1) in order to minimize the makespan of the
project. Constraints (2) specify the skill requirements of each ac-
tivity i ∈ N ∗. The minimum ﬁnish-start precedence relations with a
time-lag of zero are guaranteed by constraints (3) . Parameter M is
equal to an initial non-optimal makespan that was found through a
naive method. Constraints (4) assure that each resource k can per-
form at most one skill per activity. The logical relation between all
i,i (cid:5)  decision variables is established in constraints (5) . Constraints
z
(6)  make sure that the  disjunctive character of the resources is
maintained. If two activities i and i (cid:5) are scheduled in parallel, then
i (cid:5) ,i = 0 , which means that the LHS of constraints (6) needs to
i,i (cid:5) + z
z
be smaller than or equal to 1. As such the resource k can only per-
form a skill on either activity i or activity i (cid:5) and will not perform

(1)

(2)

(3)

(4)

(5)

(6)

3

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Table 2
Details and classiﬁcation of multi-skilled resource-constrained project scheduling literature.

Reference

Method a

Dataset

Case Study
/
/
Own
Own
Own(ProGen)
Own(PSPLIB)
Own(PSPLIB)
Own
Own(PSPLIB)
Own(PSPLIB,...)
iMOPSE

Hegazy et al. (2000)
Néron (2002)
Bellenguez & Néron (2004)
Bellenguez & Néron (2007)
Drezet & Billaut (2008)
Yannibelli & Amandi (2011)
Chen & Zhang (2012)
Correia et al. (2012)
Kolisch & Heimerl (2012)
Yannibelli & Amandi (2013)
Montoya et al. (2014)
Myszkowski et al. (2015)
Maghsoudlou et al. (2016)
Javanmard et al. (2017)
Maghsoudlou et al. (2017)
Almeida et al. (2019)
Maghsoudlou et al. (2019)
Najafzad et al. (2019)
Polo-Mejía et al. (2019)
Zabihi et al. (2019)
Chen et al. (2020)
Hematian et al. (2020)
Dang Quoc et al. (2020)
Snauwaert & Vanhoucke (2021)  GA-LS
GP-HH
Zhu et al. (2021)

Heuristic
Lower bound
Lower bound
B&B
Heuristic/TS
GA
ACO
MILP/Heuristic
GA-TS
SA-GA
B&P
ACO
IWO/NSGA-II/PSO  Own
Own
MIP/GA/PSO
Own(RanGen)
Cuckoo Search
Correia et al. (2012)  ms,1,TR | cpm | C max
MILP
Own(ProGen)
MILP/ACO
Own
DM
Own
MILP/CP
iMOPSE/Own
TLBO
Case Study
ACO
Own
MILP
iMOPSE
Cuckoo Search
Own(RanGen)
iMOPSE

Classiﬁcation
m,1,Flex | cpm | C max
ms,1,TR | cpm | C max
ms,1,va,H,TR,Flex | cpm | C max
ms,1,va,TR | cpm | C max
ms,1,va,TR | pmtn,cpm, ρi , δi ,Rvr,Svr | L max
ms,1,H,TR,E | cpm | E
ms,1,va,H,TR,{Cost,Eff} | cpm, δi ,Rvr,dl | C
ms,1,TR | cpm | C max
ms,1,H,TR,Eff| gpr,cont,Rvr,dl | C
ms,1,H,TR,E | cpm | C max ,E
ms,1,TR | cpm | C max
ms,1,H,TR,Flex | cpm,1 | C max ,C
ms,1,TR | cpm,mu | C max ,C,Q
ms,1,H,TR,{Cost,Eff} | pmtn,cpm, δn | C
ms,1,H,TR,{Cost,Q} | cpm | C,Q

ms,1,{TR, Cost} | pmtn,cpm, δi | C
ms,1,H,TR,{Cost,R} | cpm,Rvr,dl | C max ,C
ms,1,va,TR | pmtn,cpm, δi | C max
ms,1,H,TR,{Cost,Eff},LF | cpm | C max ,C,E
ms,1,H,TR,Eff,LF | cpm,1,cont | C max ,Q,E
ms,1,H,TR,{Cost,Eff,Flex}, | cpm, ρi | C
ms,1,H,TR,{Flex,Eff} | cpm,1 | C max
ms,1,H,TR,Eff| cpm , cont| C max
ms,1,H,TR,Flex | cpm,1 | C max ,C

Other

Resource substitution rules

Assignment changes during execution

Multi-project, External resources

Level switching

Skill level switching

Project portfolio management
Multi-project, under- & overcoverage

a

B&B = branch-and-bound; GA = genetic algorithm; TS = tabu search algorithm; ACO = ant colony optimisation; MI(L)P = mixed-integer (linear) programming; SA =
simulated annealing; B&P = branch-and-price; IWO = invasive weeds optimisation; NSGA-II = non-dominated sorting genetic algorithm; PSO = particle swarm optimi-
sation; DM = decision making methods; CP = constraint programming; TLBO = teaching-learning-based optimisation; LS = local search; GP-HH = genetic programming
hyper-heuristic.

two activities in parallel. The categorical skill constraints (7) spec-
j,  with
ify  that  a  resource  k  can only  perform a  mastered skill
j,k = 1 . Finally, constraints (8) –(10) display the domain of the de-
b
cision variables.

Table 2 ). The speciﬁcs of the classiﬁcation scheme, that extends the
classiﬁcation  scheme  of  Herroelen,  Demeulemeester,  &  De  Reyck
(1999) , are presented in Appendix A.

3. Classiﬁcation

In this section, we present a classiﬁcation scheme that allows
the  representation  of  multi-skilled  resource-constrained  project
scheduling problems and their extensions. Scouting the literature
for multi-skilled project scheduling problems we found that there
is an immense variety in research regarding these problems. On
top of this, many of the researched problems tend to propose so-
lution procedures for problems with characteristics that were pre-
viously unconsidered. This is mainly due to the variable nature of
multi-skilled resources. More speciﬁcally, the introduction of indi-
vidual  resources  that  can  each  impact  the  project  in  a  different
manner generates a great amount of extensions and research op-
portunities. For these reasons, an accurate and rigorous notation
is  necessary  that  can  represent  all  project  scheduling  problems
that  deal  with  multi-skilled  resources.  The  classiﬁcation  scheme
proposed  in  this  section  establishes  a  systemic  method  to  clas-
sify these problems. The purpose of this classiﬁcation scheme is to
make it more accessible and straightforward for authors to high-
light (and for readers to identify) the characteristics of the project
scheduling  problem  at  hand.  Especially  since  project  scheduling
problems with multi-skilled resources regularly have many char-
acteristics which always need to be spelled out in great detail in
current research papers. With the ever-expanding research on the
MSRCPSP, this classiﬁcation scheme promotes easier veriﬁcation of
which parts of the literature are left unconsidered and unstudied.
It also allows for researchers to situate their new problems into
the current literature. Finally, it facilitates comparing the different
multi-skilled problems and their solution procedures. We demon-
strate the potential of this new multi-skilled classiﬁcation scheme
by applying it to all papers in our literature study in Section 4 (see

4. Related literature

MSRCPSP: Hegazy, Shabeeb, Elbeltagi, & Cheema (20 0 0) were
the  ﬁrst  to  propose  a  multi-skilled  project  scheduling  problem.
In  order  to  include  resources  that  can  deal  with  multiple  skills,
their paper implemented resource substitution rules. These rules
allowed each resource of a certain type to substitute for another
type of resources, which implied that the complete workforce mas-
ters  all  skills.  In  Néron  (2002) ,  skillsets  are  proposed  to  charac-
terise multi-skilled resources instead of resource substitution rules.
This was the ﬁrst paper to deﬁne the MSRCPSP how it is deﬁned in
the current paper. Néron (2002) also presents two possible lower
bounds. More recently, multiple exact approaches and heuristic algo-
rithms have been published for the MSRCPSP. A branch-and-bound
algorithm  for  the  MSRCPSP  is  presented  in  Bellenguez  &  Néron
(2007) that uses a branching scheme that is based on reduction
of the slack of activities. Montoya, Bellenguez-Morineau, Pinson, &
Rivreau (2014) constructed a column generation algorithm within
a branch-and-price procedure. Their branching strategy was based
on reducing the time windows of the activities. In Drezet & Bil-
laut  (2008) ,  a  greedy  heuristic  and  a  tabu  search  algorithm  are
proposed for a multi-skilled scheduling problem with preemption,
deadlines, daily legal working restrictions and a maximal lateness
objective. Correia et al. (2012) propose a continuous time mathe-
matical formulation for the MSRCPSP with binary sequencing vari-
ables and integer natural date variables for the starting times of
the activities. Furthermore, they present valid inequalities to sim-
plify the mathematical formulation and a two-step approach that
combines a heuristic and a local search procedure. Maghsoudlou,
Afshar-Nadjaﬁ,  &  Niaki  (2016)  address  a  multi-skill  multi-mode
project scheduling problem with makespan, cost and quality min-
imisation  objectives.  In  their  paper,  they  compare  the  results  of

4

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

an invasive weeds algorithm, a non-dominated sorting genetic al-
gorithm  and  a  particle  swarm  algorithm.  Maghsoudlou,  Afshar-
Nadjaﬁ,  &  Niaki  (2019)  created  a  hybrid  ant  colony  metaheuris-
tic with local searches for the MSRCPSP with preemption and due
date intervals. The objective in their problem is to minimise the
total costs, which includes preemption and due date penalty costs
as well as processing costs. Polo-Mejía et al. (2019) solve a multi-
skilled project scheduling problem with partial and full preemp-
tion, deadlines and variable resource availability in a nuclear re-
search facility with multiple programming approaches. Multiple in-
teger and mixed-integer linear programming formulations are de-
signed for the MSRCPSP in Almeida, Correia, & Saldanha-da Gama
(2019) . Although the RCPSP has been addressed in a stochastic en-
vironment  in  a  multitude  of  research  papers  ( Herroelen  &  Leus,
2005 ), the research on stochastic project scheduling problems with
multi-skilled resources is very limited. Alvanchi, Lee, & Abou Rizk
(2012) presented a simulation-based approach that focusses on the
dynamic evolution of skills during a project scheduling problem.
More  recently,  Felberbauer,  Gutjahr,  &  Doerner  (2019)  proposed
two different optimization approaches for a multi-skilled project
scheduling  and  personnel  planning  problem  with  stochastic  de-
mand.

Extensions  of  the  MSRCPSP:  Bellenguez  &  Néron  (2004)  ex-
tended  the  MSRCPSP  by  introducing  hierarchical  levels  of  skill .  In
their work, multi-skilled resources were not only differentiated by
the  skills  they  possess,  but  also  by  the  level  of  that  skill.  Skill-
levels had an impact on the activity requirements, i.e. an activity
requires a skill with a certain level to be executed. Myszkowski,
Skowro ´nski, Olech, & O ´slizło (2015) also study this extension and
exhibit an ant colony optimisation procedure. In their paper they
propose the iMOPSE dataset that includes instances for the MSR-
CPSP  with  hierarchical  skills.  Zhu,  Lin,  Li,  &  Wang  (2021)  con-
structed a genetic programming hyper-heuristic approach for the
MSRCPSP  with  hierarchical  skills  that  is  tested  on  the  iMOPSE
dataset of Myszkowski et al. (2015) . Other papers have focussed
their research on the MSRCPSP with hierarchical skill levels that
have a different im pact on the scheduling problem than the ac-
tivity requirements. In Dang Quoc, Nguyen Doan, & Xiong (2020) ,
the hierarchical skill levels represent eﬃciency levels of the multi-
skilled  resources  that  have  an  impact  on  their  speed  of  work
and  therefore  the  activity  durations.  For  this  problem,  they  set
out a cuckoo search algorithm. Their solution approach was also
tested  on  the  iMOPSE  dataset.  A  similar  problem  is  researched
in  Snauwaert  &  Vanhoucke  (2021) ,  they  developed  a  genetic  al-
gorithm  with  activity-based  and  resource-based  local  searches.
Javanmard, Afshar-Nadjaﬁ, & Niaki (2017) address a multi-skilled
resource investment problem, in which the availability of skills is a
decision variable. In their problem, there is an impact of hierarchi-
cal skills on the activity durations as well as the usage cost of the
resources. Chen & Zhang (2012) and Zabihi, Kahag, Maghsoudlou, &
Afshar-Nadjaﬁ (2019) , respectively, propose an ant colony optimisa-
tion and a teaching-learning based metaheuristic for an extension
of the MSRCPSP where hierarchical levels of skills are used to dis-
tinguish the eﬃciency and the cost of the resources in the project.
Yannibelli & Amandi (2011) implement a genetic algorithm to solve
the MSRCPSP with the hierarchical levels of skills in order to max-
imise the total employee effectiveness in the ﬁnal schedule of the
project. In Yannibelli & Amandi (2013) a hybrid meta-heuristic ap-
proach is established for this problem. In the problem suggested
in Najafzad, Davari-Ardakani, & Nemati-Lafmejani (2019) , hierarchi-
cal skills are used to differentiate the consumption of a commod-
ity and the cost of the resources. In Maghsoudlou, Afshar-Nadjaﬁ,
&  Niaki  (2017)  hierarchical  skills  determine  a  difference  in  cost
and rework risk of the resources. They present three different hy-
brid cuckoo search algorithms in order to minimise the cost and
total rework risk of the activities. An extensive and essential re-

view of the literature on scheduling problems with multi-skilled
resources is addressed in Afshar-Nadjaﬁ (2020) . This review paper
includes published articles that deal with multi-skilled resources in
project scheduling, staff scheduling, production scheduling, work-
force composition and other disciplines.

Multi-project scheduling and project portfolio management:
Multi-skilled  resources  have  also  been  used  in  the  multi-project
and  project  portfolio  literature .  Kolisch  &  Heimerl  (2012)  present
a  hybrid  genetic  algorithm  -  tabu  search  procedure  for  a  multi-
project scheduling problem with skilled resources with variable ef-
ﬁciencies that inﬂuence activity durations. Chen et al. (2020) sug-
gest a multi-objective Pareto ant colony optimisation algorithm for
a problem with multi-skilled resources that are characterised by
learning and forgetting in a project portfolio problem for IT prod-
uct development. Hematian, Seyyed Esfahani, Mahdavi, Mahdavi-
Amiri, & Rezaeian (2020) address a multi-project multi-skill project
scheduling problem with learning and uncertain activity durations
that are represented by fuzzy numbers.

Summary and classiﬁcation: Table 2 presents a list with pa-
pers  of  this  section  that  deal  with  the  MSRCPSP  or  an  exten-
sion to the MSRCPSP. The column “Reference” in Table 2 presents
the  paper  reference,  while  column  “Method” displays  the  pro-
posed method to solve the problem at hand. The column “Dataset”
shows the used dataset, followed by the classiﬁcation of the stud-
ied multi-skilled project scheduling problem in column “Classiﬁca-
tion”. The column “Other” indicates whether the study deals with
some other speciﬁc extensions not explained in its classiﬁcation.

Literature growth:  Fig. 3 displays the recent growth pattern
of  research  on  the  MSRCPSP.  At  the  start  of  this  century,  the
ﬁrst peer-reviewed articles studying the MSRCPSP were published.
However, the MSRCPSP only gained traction in the academic world
from 2010 onwards. This can be due to the fact that the improv-
ing computational power allows researchers to study more diﬃcult
and larger problems. Furthermore, a substantial part of the new
research after 2015 is a result of the iMOPSE dataset published in
Myszkowski et al. (2015) . Since the publication of this dataset, a
myriad of meta-heuristic procedures for the MSRCPSP and its ex-
tensions were developed and compared.

Multi-skilled resources in other scheduling problems: In this
paper, we study skills in a resource-constrained project schedul-
ing  problem,  which  is  only  a  restricted  view  on  the  possibility
of skills in scheduling problems. Apart from resource-constrained
project  scheduling  problems,  multi-skilled  resources  have  been
featured abundantly in other scheduling problems such as work-
force scheduling, production scheduling and multi-skilled work as-
signment problems applied to various types of working sectors. An
important  overview  paper  was  published  recently  for  workforce
scheduling  problems  with  multi-skilled  resources.  De  Bruecker,
Van  den  Bergh,  Beliën,  &  Demeulemeester  (2015)  present  a  lit-
erature  review  with  both  technical  and  managerial  papers  of
workforce planning problems that regarded resources with skills.
Among  other  things,  they  set  out  the  determinants  and  conse-
quences of skills in the literature. Cai & Li (20 0 0) introduce a ge-
netic algorithm for a staff scheduling problem with cost and staff
surplus  objectives  for  a  cargo  forwarding  case.  Avramidis,  Chan,
Gendreau, L’ecuyer, & Pisacane (2010) study a multi-skilled staﬃng
and  scheduling  problem  with  agents  in  a  call  center,  for  which
they created an approach based on simulation techniques. Dynamic
multi-agent  systems  were  used  in  Othman  et  al.  (2016)  to  deal
with a multi-skilled task scheduling problem in a health organisa-
tion with stochastic patient arrivals. De Bruecker, Beliën, Van den
Bergh, & Demeulemeester (2018) constructed a three-stage mixed
integer  programming  approach  for  a  team-composition  and  staff
scheduling problem with working and training costs at an aircraft
maintenance company.

5

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 3.  Historic number of peer-reviewed articles on MSRCPSP.

5. Data generation

In this chapter, we will present the various elements of the data
generation  procedure.  The  multi-skilled  project  metrics  that  are
used as input values for the procedure are explained in Section 5.1 .
In Section 5.2 , we set out the new data creation procedure. The
speciﬁcs of the dataset design are described in Section 5.3 . Finally,
we evaluate and validate the different multi-skilled datasets that
are made available in Section 5.4 .

5.1. Multi-skilled project metrics

Skill factor: The skill factor SF

i of an activity i represents how
many of the | S| skills will be required in activity i . It is presented
in Correia et al. (2012) as follows:

(cid:2)

j

j

(cid:2)

k b

i ( r

( = max

j,k .  The  minimum  skill  availability  a min

i, j ) )  repre-
sents the minimum number of skills of skill  j that are required
to feasibly execute the complete project. The maximum skill avail-
ability a max
is determined by the sum of the skill requirements of
skill j over all activities ( =
i, j ). In the denominator, we chose to
(cid:2)
use the required skills over all activities ( a max
i, j ) and not the
peak requirement in an earliest start schedule because the MSR-
CPSP deals with various other objectives apart from makespan, as
can be seen from the classiﬁcation scheme in Section 3 . As a result,
we do not omit any skill availabilities from the dataset that could
lead to viable instances for other objectives than the makespan ob-
jective.

i r

i r

=

j

Project skill strength: The project skill strength SS measures
the  total  skill  scarceness  in  the  project  by  comparing  the  total
number of skills available in the project to the number of skills
required in the project.

i, j is equal to 1 if activity i requires skill j and

(11)

SS =

(cid:2)

(cid:2)

j a
j −
j a max
j  −

j a min
j
(cid:2)
j a min
j

(cid:2)

(15)

(cid:2)

j y i, j
| S|

SF i =

The binary variable y
0 otherwise.
(cid:4)
y i, j =

1 ,  if r i, j > 0 .
0 ,  otherwise .

(12)

Project skill factor: The project skill factor SF  speciﬁes the ra-
tio  of  the  average  number  of  skills | S|  required  in  each  activity.
This multi-skilled project parameter deﬁnes the density of the skill
requirements matrix.
(cid:2)
(cid:2)
(cid:2)
j y i, j
i
| N| · | S|

i SF i
| N|

SF =

(13)

=

Assume | S| = 4 , then a value of SF = 0 . 25 means that exactly 1 of
i = 0 . 25 , ∀ i ∈
the 4 skills will be required in all activities. Hence, SF
N ∗. Similarly, an SF = 1 signiﬁes that all 4 skills will be required
by  all  activities.  So  all  skill  requirements  will  be  strictly  greater
i = 1 ,  ∀ i ∈ N ∗. For SF = 0 . 5 and SF = 0 . 75 ,
than 0, r
on average each activity will require, respectively, 2 and 3 skills in
each activity. However, all activities can still require from 1 up to
i ∈ [0 . 25 ; 1] ,  ∀ i ∈ N ∗.
| S| skills. Therefore, SF

i, j > 0 , and SF

Skill strength: The skill strength SS

j is deﬁned by the ratio of
the amount a skill j occurs in the workforce and the amount skill j
is required in the project. The skill strength is used to measure the
scarceness of the skill in the project. It is equivalent to the resource
strength for the multi-mode resource-constrained project schedul-
ing problem as presented in Kolisch, Sprecher, & Drexl (1995) . The
skill strength is calculated as follows:

SS j =

j −a min
a
j
j  −a min
a max
j

(14)

j ,
The  number  of  resources  that  master  skill  j is  described  by  a
j =
which  is  called  the  skill  availability  of  skill  j.  Obviously,  a

j  can vary across the skills.  We incorporate

An SS equal to 0 means that the minimum amount of skills are
available in the workforce to execute the project. If SS = 0 , then
all skill strengths SS
j will be zero for all skills in the set S, which
means that all skills in the project will be scarce. A project skill
strength  equal  to  1  signiﬁes  that  for  each  skill  required  in  the
j =
project a skill will be available in the workforce. Therefore, SS
1 , ∀ j ∈ S, and the availability of all skills is very high. If the value of
the project skill strength SS lies between 0 and 1, the skill strength
α
SS
αmax  to introduce
variability over the skill availabilities ( Labro & Vanhoucke, 2008 ).
Hence, we will use a skill strength variability SSα to analyse the
impact of variable skill scarceness in the workforce. If SSα = 0 the
skill availability will be proportional for all skills. If SSα = 1 a sin-
gle  skill  type  is  mastered  by  all  resources,  while  the  other  skill
types have minimal availability. This process is further clariﬁed in
Section 5.2 . The current workforce will not be able to feasibly ex-
ecute  the  project  if  either  the  skill  strength  or  the  project  skill
strength are lower than zero, because in that case not enough skills
are available. If an SS
j is larger than 1, then the available number of
skills for skill  j is larger than the total requirement, which means
j is
that there is an excess of skills that will never be used. The SS
assumed to be equal to 1 if the maximum skill availability a max
is
equal to the minimum skill availability a min
j  , causing the denomi-
nator to be equal to 0.

j

Resource availability: The resource availability RA is a metric
for the resource scarceness of the instance. In addition, it quan-
tiﬁes  how  multi-skilled the  resources  are and  how  the  available
skills in the instance are distributed over the resources. In the RA ,
the total number of resources in the workforce | R | is divided by
the maximum number of resources possible for execution of the
project R max , both of these values are adjusted by the minimum

6

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 4.  Example of various SS − RA workforce combinations.

Fig. 5.  Example of various SSα − RAα workforce combinations (given | S| = 3 , | R | = 6 and

(cid:2)

j a j = 12 ).

number of resources needed to create a feasible workforce R min :

(16)

RA =

| R |−R min
R max −R min
(cid:2)
(cid:2)
k b
j
j,k
b min  =

k b

(cid:2)
(cid:2)
j

(cid:2)
j a
j
The  R max (=
b min )  is  the  number  of  resources  over
which  all  skills  can  be  distributed  if  all  resources  mastered  the
minimum amount of skills b min . R min cannot be determined in an
equivalent manner as R max , with b max instead of b min , because than
infeasible  combinations  of  skills | S|  and  resources | R |  can  occur.
Therefore, we calculate R min by solving a small assignment prob-
lem that takes the total number of skills (
j,k ) into account.
If R max = R min , then we assume that RA = 1 . On the one hand, if
RA is equal to 0, then the instance has the minimum number of
possible resources and hence the workforce is in its most multi-
skilled state. On the other hand, an RA = 1 signiﬁes that the work-
force contains the maximum number of resources, which means
j,k = 1 , ∀ k ∈ R . If the
that all resources will be single-skilled,
RA  lies  between  0  and  1,  the  breadth  of  the  resources  can  vary
from single-skilled to completely-skilled. Similarly to the SSα, the
α
resource availability variability RAα is introduced by use of
αmax .
If RAα = 0 , the breadth of all multi-skilled resources in the work-
force will be the same. For an RAα of 1 the workforce will consist
of a combination of single-skilled and completely-skilled resources.
Therefore, we can now analyse workforces for which the breadth
across all resources is equal and workforces for which the breadth
varies from 1 to | S| .

j b

(cid:2)

In Figs. 4 and 5 we present workforces with different param-
eter  settings  to  further  explain  the  aforementioned  parameters.

7

j r

Fig. 4 displays the skill requirements r
i, j and various different feasi-
ble workforces that can be generated based on these skill require-
ments,  the  project  skill  strength  SS and the resource availability
RA . This example contains 4 activities, two of which require two
resources that master skill 1, the other two activities require two
resources  that  master  skill  2.  Hence,  the  workforce  needs  to  be
(cid:2)
i, j ) = R min ) and the
i (
comprised of at least 2 resources ( = max
requirements demand a skill availability of at least 2 for both skill
1 and skill 2 ( = a min
j  ). If we set SS = 0 and RA = 0 , we generate the
most left workforce in Fig. 4 . This is the smallest possible feasible
workforce in terms of mastered skills and available resources. For
the second workforce we increase the RA value, which means that
we need to increase the number of resources given the number
of  mastered  skills.  Seeing  that  the  latter  is  equal  to  4,  we  gen-
erate  a  single-skilled  workforce  with  a  total  of  4  resources.  The
third  workforce  is  generated  using  a  high  project  skill  strength.
In this case, the number of available skills
j  is equal to the
i, j = 8 . Since the resource avail-
j r
number of required skills
ability is set to 0, we generate the most multi-skilled workforce
with a total of 4 resources. The last workforce on the right has the
same project skill strength as the third workforce and therefore the
number of mastered skills is equal to 8. However, the ressource
availability is high and the number of resources is maxed out to
8 single-skilled resources. To summarise, the project skill strength
SS determines the number of mastered skills bounded by the to-
tal skill requirement. An RA = 0 ( RA = 1 ) then creates the small-
est  (largest)  workforce  in  terms  of  resources  constrained  by  the
number  of  mastered  skills  determined  by  the  SS.  The  following

(cid:2)
(cid:2)
i

j a

(cid:2)

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

(cid:2)

(cid:2)

j a

Fig. 5 sets out workforces for various values of the skill strength
variability SSα and the resource availability variability RAα. In this
ﬁgure,  it  is  assumed  that  the  number  of  skills  | S|  is  3  and  the
number  of  resources  | R |  is  equal to  6.  Moreover,  in  this  exam-
ple there are 12 mastered skills to be divided over the resources
( =
j ). The workforce on the left has low skill strength variabil-
ity and low resource availability variability. This shows in the fact
that the skill availability is equal to 4 for all skills and all resources
have a breadth
j,k equal to 2. In the second workforce, we in-
crease the variability over the resources ( RAα ↑ ). As a result, there
is large disparity among the breadth of the resources. The ﬁrst 3
resources have breadth equal to 3 and the latter 3 resources are
single-skilled. Next, we only increase the skill strength variability
for the third workforce. In this case, the breadth remains 2 for all
resources, but skill 1 and 2 have a high skill availability compared
to skill 3. Lastly, for the fourth workforce both variabilities are set
to high. The workforce consists of completely-skilled and single-
skilled resources and the availability of skill 1 is a lot higher than
the availability of the other 2 skills.

j b

5.2. Data creation procedure

In  this  section,  we  will  present  the  multi-skilled  project
scheduling problem data generator. Algorithm 1 describes the out-

Algorithm 1  MSRCPSP instance generation.
1: ReadNetwork( | N| , SP )
2: r
3: do
4:

i, j ← GenerateRequirements( | N| , | S| , SF , r max

j ← GenerateSkills( | N| , | S| , r
a
j,k ← GenerateResources( | N| , | S| , r
b
5:
6: while FeasibilityCheck( | N| , | S| , | R | , r

i, j , SS, SSα)

i

, r max
i, j  )

i, j , RA, RAα, b min , b max , a
j )
i, j , b

j,k )

line of our data creation procedure. For a given number of activi-
ties | N| and a serial-parallel network indicator value SP , a project
network is obtained. The serial-parallel network indicator value SP
( I 2 in Vanhoucke, Coelho, Debels, Maenhout, & Tavares (2008) ) is
a parameter that determines the structure of the network, ranging
from 0 for a completely parallel network to 1 for a completely se-
rial network. In total, 500 networks per | N| and SP were generated
by the RanGen2 generator ( Vanhoucke et al., 2008 ). For each set-
ting and instance, a project network is randomly selected from this
set of 500 networks. Afterwards, the processing time p
i of each ac-
tivity i ∈ N ∗ and the ﬁnish-start precedence relations between the
activities are retrieved.

GenerateRequirements(): Next, the skill requirements r
i, j
are  determined  in  Algorithm  2 .  A  value  for  the  variation  in  the
skill factor along all activities in N ∗ is randomly generated, repre-
sented by SF α ∈ { 0 , 0 . 5 , 1 } . Based on the project skill factor SF  and
the desired variation in skill requirements SF α, a set of possible
i is generated for each i ∈ N ∗ using algorithms pre-
skill factors SF
sented in Van Eynde & Vanhoucke (2022) . Each activity i randomly
receives a skill factor SF
i  from this set. Hence, we know for each
activity i how many of the | S| skills it will request in the project.
If SF α = 0 , the skill factor will be equal across all activities and
i = SF , ∀ i ∈ N ∗. If SF α > 0 , then the skill factor will vary over the
SF
activities. The higher the value of SF α, the higher the disparity in
skill factor between the activities. This SF α has no impact on the
skill requirements if the project skill factor has an extreme value,
i.e. SF = 0 . 25 or SF = 1 . For each activity i ∈ N ∗, we loop over the
number of skills it requires and randomly select a new skill  j ∈ S
each time. For this skill  j, we then generate a random value be-
tween 1 and r max
i, j . Lines 10–
i, j  to determine the skill requirement r
15 of Algorithm 2 are implemented to guarantee that for an ac-
i, j ) is not greater
tivity i the sum of the skill requirements (

(cid:2)

j r

, r max
i, j  ).

i

i , ∀ i ∈ N ∗ ← GenerateAlpha( SF · | S| · | N | , | N | , SF α)

Algorithm 2  GenerateRequirements( | N| , | S| , SF , r max
1: Select random SF α ∈ { 0 , 0 . 5 , 1 }
2: SF
3: for i ∈ N ∗ do
for { 1 . . . SF
4:
do
5:
6:
7:
8:

while r
i, j ← random value [1 , r max
r
i, j  ]
end for
(cid:2)

Select random skill  j ∈ S

i · | S|} do

i, j (cid:11) = 0

j r

do

9:
10:  while
11:
12:
13:
14:
15:
16: end for

i, j > r max
i
Select random skill  j ∈ S
i, j > 1 then
if r
i, j − 1
i, j ← r
r
end if
end while

Table 3
Example: generation of skill availability a j using weights w j .
(cid:2)

Skill 1

Skill 2

Skill 3

Skill 4

j

a min
j
a max
j
a max
j  − a min
w j
w a
j
w a
j (cid:2)
j w a
j
a j − a min
a j
SS j

j

4
12
8
0.57
4.56
0.56
7
11
0.88

3
10
7
0.3
2.1
0.26
3
6
0.43

4
15
11
0.13
1.43
0.18
2
6
0.18

4
18
14
0
0
0
0
4
0

15
55
40
1
8.09
1
12
27

than the maximum activity requirement r max
. To ensure this, the
requirement of a random skill in set S is decremented by 1 as long
as the maximum activity requirement is exceeded.
GenerateSkills():  The  skill  availability  a

j  for  each  skill
j ∈ S is generated ( Algorithm 3 ). From the project skill strength SS

i

(cid:2)

Algorithm 3  GenerateSkills( | N| , | S| , r
(cid:2)
j  ) +

j a max
−
j a
j
j , ∀ j ∈ S ← GenerateAlpha(1, | S| , SSα)

j ← SS · (

j a min

i, j , SS, SSα).
(cid:2)
j a min
j

(cid:2)

1:

j · (a max
j
w a
j (cid:2)
j  +
j w a
j

− a min
j  )
(cid:2)
· (

j (a

j − a min

j  ))

2: w
3: for  j ∈ S do
4:  w a
← w
j
j ← a min
a

5:

j ← a
a
do

6: end for
7: for  j ∈ S do
8:  while a
9:
10:
11:
12:
13:
14:
15: end for

j  do

j > a max
j − 1

Select random skill l ∈ S

while  j = l or a
l ← a
l + 1
a
end while

l ≥ a max
l

(cid:2)

j a

k b

j,k =

(cid:2)
(cid:2)
j

j ). A set of weights w

we are able to calculate the total number of skills in the work-
j ∈ [0 , 1] is created
force (
based on SSα to introduce the desired variation in the skill avail-
α
αmax  metric ( Van Eynde & Vanhoucke, 2022 ).
abilities based on the
The  sum  of  these  weights  w
j  is  equal  to  1  and  determine  how
the available skills in the workforce will be divided over the skills
in the project, as shown in the following example ( Table 3 ). Obvi-
j is not allowed to be greater than its
ously, the skill availability a

8

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

maximum availability a max
j  . Therefore, we implemented a method
(line 7–15) that randomly shifts the superﬂuous availability of skill
j to other skills l.

j

j

j will be equal to 1 and the other weights w

In Table 3 , we show an example of how the skill availability
j  is determined for each skill  j ∈ S. In this example, we assume
a
that the project skill strength SS is equal to 0.3 and that the values
for the minimum and maximum skill availability are as shown in
and a min
rows 2 and 3 of Table 3 . As explained in Section 5.1 , a max
can be derived from the skill requirements r
i, j . The skill require-
ments  are  not  provided  in  this  example.  Next,  we  generate  the
j  for each of the four skills based on the value of SSα.
weights w
The weights generated in this example coincide with an SSα of 0.5.
j = 0 . 25 , ∀ j ∈ S. If SSα = 1 , then a single weight
If SSα = 0 , then w
l , l ∈ S \ { j} , will be
w
equal to 0. In order to take the possible range of available number
of skills for each skill into account, adjusted weights w a
j are created
j with the possible number of skills
by multiplying the weights w
for skill  j ( a max
j  ). As follows for skill 1, 0 . 57 · 8 = 4 . 56 . Since
and a min
we know the value of SS, a max
j  , we are able to determine
j
(cid:2)
j = 0 . 3 · 40 + 15 = 27 ).  Subtracting
the  total  skill  availability  (
j a
the minimum skill availability from this total skill availability pro-
duces the number of skills that can be distributed over the skills
(cid:2)
j  ) ). In this example, the number of skills that we can
(
assign on top of the minimum availability is equal to 12. This value
is now multiplied with the relative fraction of the adjusted weights
w a
j (cid:2)
j w a
j

j . For skill 1, we calculate
as follows, a 1 = 0 . 56 · 12 + 4 = 10 . 76 ≈ 11 (formula shown on line
5 of Algorithm 3 ). Since SSα = 0 . 5 , the skill strengths SS
j  display
substantial variation in this example.

to establish the skill availability a

j − a min

− a min

j (a

j

GenerateResources():  When  the  skill  availabilities  are
known,  the  skill  distribution  b
j,k  can  be  generated  in  order  to
create  the  ﬁnal  multi-skilled  workforce  ( Algorithm  4 ).  The  min-

Algorithm 4  GenerateResources( | N| , | S| , r

i, j , RA, RAα, b min , b max , a

j ).

j , b min , b max )

(cid:2)

j , | R | , RAα)

j a

j b

j,k )

(cid:2)

(cid:2)

j,k , ∀ k ∈ R ← GenerateAlpha(

j ,

(cid:2)

for k ∈ R do

j,k ← LeftﬁllMatrix( a
b
end for

j a
j
1: R max ←
b min
2: R min ← GetMinResources( r
i, j , a
3: | R | ← RA · (R max − R min ) + R min
j b
4:
5: for  j ∈ S do
6:
7:
8:
9: end for
10: if LeftﬁllError then
11:
12:
13:
14:
15:
16:
17: else
j,k ← Scramble( b
b
18:
19: end if

end if
go to GenerateSkills()

j,k )

infeasibilitycounter ← infeasibilitycounter +1
if infeasibilitycounter > 500 then
DecrementAlpha( SSα, RAα)
infeasibilitycounter ← 0

imum  R min  and  maximum  R max  number  of  resources  are  calcu-
lated ﬁrst as explained in Section 5.1 . These values, together with
the resource availability RA , can determine the total number of re-
sources | R | in the workforce. In order to introduce variability in
the mastered skills of the resources, a set for the breadth
j,k
of  all  resources  k ∈ R  is  generated  according  to  the  skill  avail-
abilities and the RAα ( Van Eynde & Vanhoucke, 2022 ). Since we
j,k ) from
know the row-sums of the skill distribution matrix (
Algorithm 4 and the column-sums of the skill distribution matrix

j b

j b

(cid:2)

(cid:2)

(cid:2)

j =

k b

( a
j,k ) from Algorithm 3 , we can generate the multi-skilled
workforce. The skill distribution matrix is left-ﬁlled as shown in
the left matrix of Fig. 6 . In this example, we assign the ﬁrst and
second skill to resources 1–3. Then, the third skill is assigned to
resources  1  and  4,  seeing  that  resources  2  and  3  have  already
reached their number of mastered skills. Finally, skill 4 is assigned
to resource 1. Afterwards, the skill distribution is scrambled, while
keeping the row- and column-sums equal, by swapping skills of
two random resources many times. In Fig. 6 , we swap skills 1 and
3 of resources 3 and 4 without changing the row- or column-sums.
The  LeftfillMatrix() -procedure  can  sometimes  lead  to
a  LeftfillError() .  This  is  due  to  the  Gale-Ryser  theorem
( Brualdi, 1980 ), which states that for a certain set of row-sums and
a set column-sums a feasible matrix exists if and only if the con-
jugate form of the row-sums dominate the column-sums, or vice-
versa. From the example in Fig. 7 , we can show how in certain
cases the conditions of the row-sums and column-sums can not be
satisﬁed at the same time. On the one hand, if we conform to the
row-sums and assign skill 4 to resource 2, then the skill availability
of skill 2 will be 1 skill short and skill 4 will have one superﬂuous
skill. On the other hand, assigning skill 2 to resource 3 will lead to
correct skill availabilities, but the breadth of resources 2 and 3 will
be incorrect. To deal with this situation and make sure that we cre-
ate a feasible matrix, we start over with the GenerateSkills()
in Algorithm 3 when a LeftfillError() occurs ( Algorithm 1 ).
If no feasible matrix has been generated after 500 iterations, then
we decrement the value of SSα or RAα with 0.05, until a feasible
matrix has been found. The chance of infeasible matrices is lower
for decremented values of SSα and RAα because of the decreased
disparity in the values of the row-sums and column-sums.

(cid:2)

j∈ S a

FeasibilityCheck(): The generation procedure ends with
the FeasibilityCheck() procedure, which checks whether the
generated instance is feasible. This FeasibilityCheck() works
as a rejection method in order to ﬁnd feasible instances since the
problem that addresses ﬁnding a feasible multi-skilled workforce
given a skill availability
j  for a ﬁxed number of resources
| R | is NP-hard. A concise version of the complexity proof for this
problem is provided in Appendix B. As explained in Section 2.2 ,
the example in Fig. 2 shows the skill requirements r
i, j  and skill
j,k of an infeasible instance. FeasibilityCheck()
distribution b
makes use of an assignment problem to check the feasibility of the
instance. Since the serial scheduling of all activities in N can lead
to a feasible solution of the MSRCPSP, the feasibility of instance can
be checked by conﬁrming the feasibility of each activity separately.
The mathematical formulation displayed below is solved for every
activity i ∈ N ∗. If this mathematical problem turns out to be infea-
sible for any activity, the skills and resources are generated anew.
The problem speciﬁed below is similar to the ﬁxed job scheduling
problem used in Bellenguez & Néron (2007) to ensure the validity
of a solution to the MSRCPSP.
(cid:3)

(cid:3)

Min

x

j,k

j∈ S

k ∈ R

s.t.

j,k ≤ b
x

j,k

(cid:3)

j,k = r i, j
x

k ∈ R
(cid:3)

j,k ≤ 1
x

j∈ S

∀ j ∈ S, k ∈ R

∀ j ∈ S

k ∈ R

(17)

(18)

(19)

(20)

j,k ∈ { 0 , 1 }
x
j,k  is equal to 1 if resource k performs skill  j.
Decision variable x
Constraints (18) ensures that the resources only perform mastered

∀ j ∈ S, k ∈ R

(21)

9

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 6.  Left: A leftﬁlled b

j,k -matrix, Right: b

j,k -matrix after the scramble.

Fig. 7.  Example of the Gale-Ryser theorem.

Table 4
Parameter settings for generated data.

Parameter
| N|
| S|
SP
r max
i, j
r max
i
SF
SS
SSα
RA
RAα
b min − b max
Instances per setting
Total instances

Value
{ 30 , 60 , 90 }
4
{ 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 }
12
4
{ 0 . 25 , 0 . 5 , 0 . 75 , 1 }
{ 0 , 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 , 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 , 1 }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
{ 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
1–4
5
178,200

skills.  The  skill  requirements  are  guaranteed  in  Constraints  (19) .
Constraints (20) specify that each resource k can at most perform
1 skill. Finally, the decision variable is deﬁned in Constraints (21) .

5.3. Generator settings

Table  4  shows  the  values  of  the  parameters  for  our  gener-
ated  data  instances.  The  instances  include  projects  with  | N| ∈
{ 30 , 60 , 90 } . For the SP, we have decided to take a wide range of
values  to  be  able  to  analyse  the  impact  of  the  project  network
in  multi-skilled  project  scheduling  problems.  We  generated  500
networks per SP ∈ { 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 } and then randomly picked
from the according 500 networks for every instance. The number
of skills | S| in each instance is set at 4, which is the same as in the
dataset of Almeida, Correia, & Saldanha-da Gama (2015) . We have
included the parameter value r max
i, j  which determines that the max-
imum number of resources that can be required by a single skill in
an activity is equal to 4. Similarly, we incorporated the r max
, which
sets the maximum number of resources that can be required by
a single activity to 12. Obviously, r
. In
i, j  and
other datasets the r max
is not speciﬁed and is left unbounded in
· | S| . However, we de-
the instances, which means that r max
= r max
i, j
cided against this since an unbounded r max
substantially increases
the chance that the skill requirements of a single activity would
dominate  the  skill  requirements  of  most  other  activities  in  the
project. Consequently, this would imply that R min ≈ R max  for low
values of SS. This, in turn, means that only a very limited number
of workforces can be generated across all RA values, which reduces

i, j ≤ r max
i

i, j ≤ r max

j r

(cid:2)

i

i

i

i

j

=

(cid:2)

i r

the possibility for interesting analysis on the lower SS values. The
instances in the dataset have all possible project skill factors for
| S| = 4 , meaning that SF ∈ { 0 . 25 , 0 . 5 , 0 . 75 , 1 } . We have decided to
generate instances with a wide range of project skill strength val-
ues,  SS ∈ { 0 , 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 , 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 , 1 } .  Furthermore,
the  instances  have  resource  availabilities  from  0  to  1  in  steps
of 0.2, RA ∈ { 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 } . To clarify, for the project skill
strength SS we generate instances with more values than for the
resource availability RA .  As  mentioned in Section  5.1 , in the de-
nominator of the SS we use the total skill requirement to calcu-
late the maximum number of skills ( a max
i, j ). This choice in-
j in the project
creases the number of possible skill availabilities a
instances. Therefore, we decided to enhance the number of SS val-
ues to be able to better analyse the project skill strength and the
impact of the skill availability on the objectives. For the variabil-
ity parameters SSα and RAα, we created three ranges from which
a random value will be selected. If the SSα or the RAα is set to
‘low’, a value will be selected from the range [0,0.33]. A ‘medium’
value is randomly selected from [0.33,0.66] and a ‘high’ value from
[0.66,1]. We decided to use ranges for the variability parameters
because set values of 0, 0.5 and 1 would only lead to an analy-
sis of extreme variability options. Additionally, it would have been
hard to generate a feasible workforce each time both parameters
had a value equal to 1, as we have mentioned in the previous sec-
tion and in Fig. 7 . Finally, the resources in the instances can be
j,k ∈ { 2 , . . . , | S| − 1 } )
single-skilled ( b
j,k = b max = | S| ). Per setting, we decided
and completely-skilled ( b
to generate a total of 5 instances. As a result, the total number of
generated instances is equal to 178,200.

j,k = b min = 1 ), multi-skilled ( b

5.4. Data overview, evaluation and validation

In  this  section,  we  will  evaluate  the  generated  instances  of
our  data  generator.  In  Fig.  8  we  set  out  the  parameters  ex-
plained  in  Section  5  on  two-dimensional  scatterplots  to  analyse
how  the  dataset  covers  the  feature  space  of  multi-skilled  work-
forces in project scheduling problems. The scatterplots on the top
row  present  the  combinations  of  values  included  in  the  current
dataset. These plots clearly show the discrete values that were de-
cided upon and are revealed in Table 4 . Obviously, it would take us
too far to generate instances for all possible parameter values. To
that regard we generated a representative reference set that con-
tains values for a substantially larger amount of discrete values in
order to show the range of possibilities for our data generator. The
scatterplots of the reference set are presented in the bottom row of
Fig. 8 . The leftmost plot exhibits the skills and resources, in terms
of  SS and  RA .  The  second  and third  scatterplot  set  out  the  skill
strength SS and resource availability RA to their variabilities SSα
and RAα. The scatterplot on the right shows what combinations of
variability are included in this dataset.

The (SS − RA ) scatterplots reveal that for all discrete values of
project skill strength and resource availability combinations work-
forces  have  been  generated  in  this  dataset.  This  means  that  we
have created a great range of workforces with different sizes and
characteristics.  The  (SS − SSα)  plot  shows  that  we  have  a  clear
spread  over  most  SS and  SSα values  except  for  workforces  with

10

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 8.  Parameter scatterplots of the complete dataset and the representative scatterplots.

j

(cid:2)

high SS and high SSα values. This is due to the fact that it is hard
to create disparity (high SSα) between the skill availabilities when
there is a high number of mastered skills
j  (high SS). More-
j a
j  per  skill  j is  bounded  by  its  a max
over,  the  skill  availability  a
and therefore the availability is distributed over more than 1 skill
which prevents great disparity between the skills. The (RA − RAα)
scatter graph displays a slightly different parameter distribution as
for the (SS − SSα) plot. Namely, only for RA values close or equal
to 1 no workforces are featured in the dataset. The reason for this
is that if RA (cid:13) 1 the number of resources is close to the number
(cid:2)
of  mastered  skills  ( | R | = R max =
j ).  From  this  it  follows  that
most or all resources will be single-skilled, which reduces the pos-
sible  disparity  in  the  breadth  of  the  resources.  Lastly,  from  the
(SSα − RAα) scatterplot we can extract that for higher values of
SSα it becomes gradually more diﬃcult to generate instances. Since
a workforce with high SSα possesses, in most cases, one skill that
has a substantially larger availability than the other skills, the vari-
ability in the breadth of the resources will be very restricted. Nev-
ertheless, we still generated workforces for almost all (SSα − RAα) -
combinations.

j a

In order to further evaluate our dataset, we implement the skill
criticality and advanced resource criticality of Snauwaert & Van-
houcke (2021) as evaluating parameters for our new dataset. The
skill  criticality  SC
j  of  a  skill  j is  a  metric  for  the  importance  of
each skill in the project.

SC j =

(cid:2)

(cid:2)

i (r i, j · p i )
(cid:2)
j,k ·
i p i
k b

(22)

On the one hand, a skill that is required a lot in the activities,
but not mastered frequently in the workforce will have a very high
skill criticality. On the other hand, skills that are mastered by many
resources but not required a lot will be not very critical. The ad-
vanced resource criticality RC a
k of a resource k measures the signif-
icance of a resource by the sum of the skill criticality of its mas-
tered skills. Therefore, a resource that masters more critical skills
will be a more critical resource. The ranked skill criticality RSC
j or-
ders the skills in terms of skill criticality such that the most critical
skill gets a value of | S| . The formula for the advanced resource crit-
icality is slightly modiﬁed here because this paper does not deal
with the depth of the resources:
RC a

(23)

(RSC j · b

j,k )

(cid:3)

k =

j

Fig. 9 presents the average skill criticality A v gSC of all skills in S
and the average resource criticality A v gRC of all resources in R . This
graph clearly shows that our dataset includes instances with low
and  high  average  skill  criticality  and  resources  criticality.  Never-

11

theless, it seems that no instances with high A v gSC and high A v gRC
are covered. Since a high A v gSC means that the number of required
skills is close to the number of mastered skills at every point in
the project, this occurs generally when the project skill factor is
equal to 1. Consequently, the minimum number of resources in the
workforce R min will be high, which means that the resources will
be predominantly single-skilled and that the average resource crit-
icality will remain rather low. The second plot sets out the min-
imum  and  maximum  skill  criticality.  This  shows  that  there  are
instances without critical skills (bottom-left), instances with only
critical skills (top-right) and instances with both low and highly
critical skills (top-left). From the scatterplot on the right we can
make  the  same  conclusions.  Our  dataset  features  instances  with
only single-skilled resources (bottom-left), instances in which all
resources are completely-skilled and highly critical (top-right) and
also instances in which there is a mix in the criticality of the work-
force (top-left).

In  the  last  part  of  this  section,  we  will  parametrically  com-
pare the feature space of our  current dataset to existing bench-
mark  datasets  in  the  literature.  There  are  currently  3  datasets
available in the literature for the MSRCPSP. We were able to re-
trieve the data used in Montoya et al. (2014) from Young, Feydy,
& Schutt (2017) . We implemented the data generator of Almeida
et al. (2015) to generate the dataset used in Almeida, Correia, &
Saldanha-da Gama (2016) and in Correia et al. (2012) . Their gen-
erator utilises a modiﬁed resource strength MRS to facilitate the
skill requirement and workforce generation. This MRS is fairly sim-
ilar to the skill strength in our proposed research. However one
value  of  the  MRS corresponds  to  different  values  of  the  SS and
SSα. Myszkowski et al. (2015) proposed their iMOPSE dataset for
the MSRCPSP. Their dataset has some speciﬁcs, including 1 skill re-
j,k  of all
quirement per activity (
resources is equal to 6. As is clear from Fig. 10 , our new dataset
covers a  larger range of  the feature space in terms  of resources
and skills than other datasets from the literature. This may allude
to the fact that these datasets did not focus on multi-skilled work-
force analysis. However, our data generator also considers a greater
range of project networks (determined by SP -value). Namely, we
consider  SP -values  in  the  range  [0 . 1 ; 0 . 9] ,  while  Almeida  et  al.
(2015) considers networks in the range [0 . 17 ; 0 . 52] , Montoya et al.
(2014)  networks  in  the  range  [0 . 1 ; 0 . 38]  and  Myszkowski  et  al.
(2015) networks in the range [0 . 01 ; 0 . 2] . In terms of multi-skilled
workforce  generation, we can  identify from  the  scatterplots  that
the  current  datasets  in  the  literature  do  not  include  instances
with  high  resource  availabilities.  Therefore,  multi-skilled  project
scheduling  problems  with  low-skilled  workforces  are  not  repre-
sented.  The  dataset  of  Montoya  et  al.  (2014)  contains  some  in-

i, j = 1 ) and the breadth

j b

j r

(cid:2)

(cid:2)

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 9.  Analysis of the skill and resource criticality in the dataset.

Fig. 10.  Comparison of the workforce variety in literature datasets and validation with empirical instances.

stances for high skills strength values, while this is not the case
for Almeida et al. (2015) . Myszkowski et al. (2015) generated in-
stances with a project skill strength higher than 1, which means
that the number of mastered skills is higher than the total skill re-
quirement in the project. Most notably is that all literature datasets
only contain instances with low SS and low RA and none of them
generated instances for high SS and RA . In Section 6 we analyse
if these newly covered parts are as diﬃcult as other parts of the
feature space and can yield interesting insights.

In addition to artiﬁcial instances, we have also gathered 7 em-
pirical instances for the MSRCPSP that are collected from a soft-
ware  company  and  companies  that  operate  in  the  railway  con-
struction  industry.  These  empirical  instances  are  also  shown  on
Fig. 10 . Of these instances, 4 have a workforce with only single-
skilled resources (shown as squares on the plots), while the other
3 projects were executed by a multi-skilled workforce (shown as
circles on the plots). The 4 data points at the top of the scatter-
plots of Fig. 10 are the instances with a single-skilled workforce,
i.e. single-skilled workforces have a resource availability RA equal
to 1. The 3 empirical instances with multi-skilled workforces have
a RA equal to 0.32. This remains the same for all 3 instances be-
cause the exact  same workforce executed 3 different projects in
these instances. Of course, the skill strength SS varies because it
depends on the skill requirements of the activities in the project.
These real-world applications show the relevance and importance
of our new data generation procedure. Not only is it clear that the
benchmark  datasets  do  not  consider  single-skilled  workforces  in
project scheduling problems, Fig. 10 also reveals that some empiri-
cal multi-skilled workforces are not considered by the datasets that
are currently available.

On top of these 7 empirical instances, we discussed with one of
the companies if some of the single-skilled workers could actually
perform any of the other skills in order to create a multi-skilled
workforce. Based on the degrees of freedom set by the company,
we were able to create 12 derivative empirical instances based on
3  of  the  4  single-skilled  instances  by  removing  some  of  the  re-
sources and adding their mastered skills to other resources (shown
as triangles on Fig. 10 ). For example, in these software projects the
jobs of the project engineer and the signalling system engineer are
fairly  similar  and  could  be  performed  by  the  same  resource.  As
such, we found that empirical instances with equal skill strength
SS (because the number of skills remains equal) and lower resource

availability RA (because the number of resources is reduced) are
highly probable in real-life projects. If we redistribute the skills in
the workforces of the empirical instances with single-skilled work-
forces,  we  can  create  more  representative  instances  that  can  be
situated in the SS − RA graph. Some of these derivative instances
are clearly featured in the benchmark datasets of Montoya et al.
(2014) and Almeida et al. (2015) , while others are left unconsid-
ered.

In summary, we can state these empirical instances show the
value  of  our  artiﬁcial  datasets  and  validate  the  data  generation
procedure of Section 5 and its assumptions. The complete set of
empirical  instances  (MSLIB5),  together  with  the  instances  of  the
3 benchmark datasets, are available on our website https://www.
projectmanagement.ugent.be/research/data .

5.5. Dataset design

In  this  section,  we  propose  several  subsets  of  the  complete
dataset presented in Section 5.2 . The aim of these different subsets
is to create multi-skilled datasets that ﬁt the research requirements
of each researcher in the ﬁeld of multi-skilled project scheduling.
The speciﬁcs and characteristics of the datasets will be presented
along  the  following  lines.  The  datasets  of  this  section  are  also
available  on  our  website  https://www.projectmanagement.ugent.
be/research/data .

Table 5 displays an overview of the dataset design of the dif-
ferent sets that will be published online. In MSLIB1, we have as-
sembled a basic set for research on the MSRCPSP. It consists of a
varying set of projects with different project characteristics and of
size | N| = 30 . The instances in this set possess a large spread of
multi-skilled workforces, both in terms of skills and in terms of
resources. However, no considerable variability is included in the
workforces. Hence, SSα and RAα are locked on the lowest setting.
MSLIB2 focusses more on the project than on the workforce. This
set is useful for researchers that would like to solve the MSRCPSP
for a wide range of projects with a smaller but still diversiﬁed set
of  multi-skilled  workforces.  More  speciﬁcally,  it  contains  diverse
projects of 30, 60 and 90 activities and workforces with a wide
range of skills and resources. As in MSLIB1, the variability in the
workforce is set to the lowest range. MSLIB3 is created speciﬁcally
for research on multi-skilled workforce analysis. Therefore it con-
tains a substantial set of small and large workforces with variabil-

12

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Table 5
Parameter settings of the datasets.

Parameter
| N|
SP
SF
SS
RA
SSα
RAα
Instances per setting
Total instances

MSLIB1

30
{ 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 }
{ 0 . 25 , 0 . 5 , 0 . 75 , 1 }
{ 0 , 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 , 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 , 1 }
{ 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 }
[0,0.33]
[0,0.33]
5
6,600

MSLIB2
{ 30 , 60 , 90 }
{ 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 }
{ 0 . 25 , 0 . 5 , 0 . 75 , 1 }
{ 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 }
{ 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 }
[0,0.33]
[0,0.33]
5
9,000

MSLIB3

30
{ 0 . 1 , 0 . 3 , 0 . 5 , 0 . 7 , 0 . 9 }
{ 0 . 25 , 0 . 5 , 0 . 75 , 1 }
{ 0 , 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 , 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 , 1 }
{ 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
1
11,880

Table 6
Overview of the parametric analyses in the computational experiments.

Parameter

Analysis

SP
SF
SS
SSα
RA
RAα

Activity network
# of required skill types
# of mastered skills
Variability in skill availability
# of resources
Disparity in breadth

Diﬃculty analysis (CPLEX)
More serial network, diﬃculty ↓
Minimal impact
# of mastered skills ↑ , diﬃculty ↓
Variability ↑ , diﬃculty ↓
# of resources ↑ , diﬃculty ↓
Minimal impact

Table 7
Overview of the managerial insights.

Parameter

Analysis

Managerial insights

SS

RA

% MS

# of mastered skills

# of resources

Multi-skilled % in workforce

- Parallel networks: average # of mastered skills ≤ 40% total skill requirement
- Serial networks: average # of mastered skills ≤ 20% total skill requirement
- Parallel networks: average # of resources ≤ 60% mastered skills
- Serial networks: # of resources has no impact on makespan
- Multi-skilled workforces need on average 18% more skills to achieve the
same makespan as a single-skilled workforce

ity in both the skill availability and the breadth of the resources.
This set only considers projects of 30 activities.

6. Computational experiments

In the following section, we analyse the results from solving the
MILP model of Section 2.3 for all instances of the complete dataset
using  CPLEX  12.6  with  a  time  limit  of  60  seconds  and  solving
the same instances with a meta-heuristic algorithm. The compu-
tational experiments consist of two main parts. A quick overview
of the computational experiments is displayed in Tables 6 and 7 .
First,  we  will  analyse  the  impact  of  all  parameters  presented  in
Section 5 using the obtained solutions (see Table 6 ). The results
will reveal the relation between the diﬃculty of an instance and
the values of the instance parameters. Second, we provide man-
agerial insights regarding important research questions for multi-
skilled workforces (see Table 7 ). More speciﬁcally, the size of the
workforce in terms of skills and resources is investigated as well
as the multi-skilling in the workforce.

6.1. Parametric dataset analysis

In this section, we compare the results for the projects with 30,
60 and 90 activities for several values of the serial-parallel indi-
cator SP , the project skill strength SS and the resource availability
RA (see Table 8 ). In this table the solutions are classiﬁed into three
main groups:

• Optimal  %OPT:  the  percentage  of  instances  for  which  CPLEX

could provide an optimal solution within the time limit.

• Feasible %FNO: the percentage of instances for which a feasi-
ble but no guaranteed optimal solution was found. In this case,
CPLEX provided the best found solution within the time limit,
together with a lower bound.

• Infeasible  100-%OPT-%FNO:  the  percentage  of  instances  for
which no feasible solution was found within the time limit of
60 seconds (results not shown in Table 8 ).

Additionally,  Table  8  displays  the  average  gap  percentage
(%GAP) of the solutions from CPLEX and from a genetic algorithm
(GA) based on the procedure proposed in Snauwaert & Vanhoucke
(2021) :
% GAP = BestSol − LB CPLEX ) /BestSol

(24)

BestSol  is  the  lowest  feasible  integer  solution  generated  by
CPLEX  or  the  GA.  For  the  instances  in  %OPT  this  is  an  optimal
solution, for the instances in %FNO this is the best feasible solu-
tion. LB CPLEX  is the lower bound determined by CPLEX by relaxing
the integrality constraints, which is the default lower bound cal-
culation in CPLEX. Note that the quality of the %GAP will depend
greatly on the lower bound LB CPLEX  found by CPLEX. Table 8 also
exhibits the average CPU time (in seconds) for the GA. Lastly, we
have also added a column that explains whether the corresponding
parametric values per row lead to instances that were not part of
other benchmark datasets. “(cid:2) ” means that this group of instances
is new (and was not considered previously) and “≈” signiﬁes that
the group of instances was partially considered or nearby paramet-
ric values were generated. A blank cell means that at least one of
the benchmark datasets generated instances for parameters with
the according values.

SP-SS-RA Analysis: Table 8 shows that for increasing values of
SP  the  number  of  optimal  and  feasible  solutions  for  CPLEX  in-
creases. From these results, it appears that more serial projects can
be solved to optimality more easily in most cases, which is in line
with other research. For an SP = 0 . 1 , there are groups for which
the %GAP is higher than 70%, for projects with an SP  value of 0.5
or higher this signiﬁcantly decreases to averages of at most 14.8%.
For the project skill strength SS, it is clear that the lower its value

13

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Table 8
Comparison between instances of different sizes for various SP, SS and RA values.

SP

SS

RA  New

| N| = 30

CPLEX

GA

| N| = 60

CPLEX

GA

| N| = 90

CPLEX

GA

0.1

0

0.5

1

0.5

0

0.5

1

0.9

0

0.5

1

≈

(cid:2)

(cid:2)
≈

0
0.4
0.6  ≈
1
0
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
(cid:2)
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
≈
0.4  ≈
0.6  ≈
1
0
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
(cid:2)
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
(cid:2)
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
(cid:2)
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1
0
(cid:2)
0.4  (cid:2)
0.6  (cid:2)
(cid:2)
1

%OPT

%FNO

%Gap

%Gap

CPU

%OPT

%FNO

%Gap

%Gap

CPU

%OPT

%FNO

%Gap

%Gap

CPU

0.0%
0.0%
0.0%
1.1%
13.9%
50.6%
71.1%
93.3%
34.4%
98.9%
100.0%
100.0%
38.3%
55.6%
58.3%
58.3%
100.0%
100.0%
100.0%
100.0%
99.4%
100.0%
100.0%
100.0%
99.4%
98.9%
98.3%
97.2%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%

100.0%
100.0%
100.0%
98.9%
76.7%
45.6%
23.3%
5.6%
59.4%
1.1%
0.0%
0.0%
61.7%
44.4%
41.7%
41.7%
0.0%
0.0%
0.0%
0.0%
0.6%
0.0%
0.0%
0.0%
0.6%
1.1%
1.7%
2.8%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%

78.9%
77.1%
75.3%
71.3%
61.3%
32.2%
20.5%
4.1%
50.1%
0.7%
0.0%
0.0%
14.8%
11.7%
12.3%
10.2%
0.0%
0.0%
0.0%
0.0%
0.1%
0.0%
0.0%
0.0%
0.1%
0.1%
0.2%
0.1%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%

63.6%
67.0%
66.3%
68.8%
31.1%
20.7%
19.9%
8.5%
22.3%
0.0%
0.0%
0.0%
8.9%
12.8%
14.8%
23.5%
0.5%
0.8%
0.7%
1.6%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.1%
2.5%
0.1%
0.0%
0.1%
0.2%
0.0%
0.0%
0.0%
0.0%

12.6
13.4
13.4
13.4
13.4
13.5
13.4
13.2
14.4
14.4
14.8
14.8
14.4
14.4
14.5
13.3
13.6
13.6
13.8
13.6
13.6
13.8
13.8
14.0
12.0
12.1
11.9
11.8
13.5
14.0
13.9
13.9
13.7
14.0
14.1
14.1

0.0%
0.0%
0.0%
0.0%
26.7%
67.8%
85.6%
100.0%
51.1%
100.0%
100.0%
100.0%
13.9%
42.8%
40.0%
46.7%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
78.9%
85.0%
87.8%
83.9%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%
100.0%

100.0%
96.1%
96.7%
79.4%
13.9%
16.6%
12.8%
0.0%
9.4%
0.0%
0.0%
0.0%
86.1%
57.2%
60.0%
53.3%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
21.1%
15.0%
12.2%
16.1%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%

92.8%
96.3%
97.6%
94.0%
68.7%
30.6%
14.5%
0.0%
46.3%
0.0%
0.0%
0.0%
35.6%
34.0%
31.1%
28.9%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
1.3%
0.9%
0.7%
0.7%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%
0.0%

73.3%
71.9%
70.2%
67.9%
3.7%
6.6%
7.3%
10.8%
16.4%
0.0%
0.0%
0.0%
15.9%
18.6%
17.7%
25.3%
0.3%
0.5%
0.3%
1.0%
0.0%
0.0%
0.0%
0.0%
0.6%
0.9%
0.6%
3.1%
0.0%
0.0%
0.0%
0.1%
0.0%
0.0%
0.0%
0.0%

45.9
47.7
47.5
49.1
51.2
51.2
51.0
51.3
49.5
49.3
49.0
49.2
51.1
51.1
50.9
47.8
52.1
52.1
52.2
52.3
51.1
50.8
50.8
50.9
46.3
47.3
47.6
47.6
48.2
49.3
49.3
49.6
51.3
51.2
51.3
51.4

0.0%
0.0%
0.0%
0.0%
24.4%
75.6%
99.4%
100.0%
48.9%
100.0%
77.8%
56.7%
3.3%
25.0%
29.4%
31.7%
100.0%
100.0%
100.0%
100.0%
99.4%
100.0%
95.6%
77.8%
70.6%
80.0%
76.7%
81.1%
100.0%
100.0%
100.0%
100.0%
100.0%
99.4%
99.4%
74.4%

46.1%
22.2%
23.9%
11.7%
20.0%
22.8%
0.6%
0.0%
28.3%
0.0%
22.2%
18.3%
96.7%
75.0%
70.6%
68.3%
0.0%
0.0%
0.0%
0.0%
0.6%
0.0%
3.9%
13.9%
29.4%
20.0%
23.3%
19.9%
0.0%
0.0%
0.0%
0.0%
0.0%
0.6%
0.0%
13.3%

97.6%
99.8%
99.9%
99.9%
70.8%
24.5%
0.6%
0.0%
50.6%
0.0%
22.2%
43.3%
44.2%
43.4%
37.3%
35.9%
0.0%
0.0%
0.0%
0.0%
0.1%
0.0%
4.4%
22.2%
1.5%
2.2%
2.5%
0.8%
0.0%
0.0%
0.0%
0.0%
0.0%
0.6%
0.6%
25.5%

73.7%
72.2%
72.5%
69.8%
2.5%
4.5%
5.2%
8.5%
14.8%
0.0%
0.0%
0.0%
20.1%
22.5%
21.2%
26.6%
0.0%
0.1%
0.4%
1.1%
0.0%
0.0%
0.0%
0.0%
1.1%
1.3%
1.4%
3.5%
0.0%
0.0%
0.0%
0.1%
0.0%
0.0%
0.0%
0.0%

110.1
113.8
111.9
116.0
132.1
128.7
128.2
123.7
126.7
118.2
126.5
126.3
134.9
135.3
136.0
128.9
129.7
128.9
130.3
129.1
136.1
134.3
131.3
132.1
133.7
131.6
131.8
129.7
131.5
131.2
131.5
133.8
147.9
146.1
146.3
146.6

the more diﬃcult it is to ﬁnd an optimal solution. Seeing that the
SS determines the number of available skills in the workforce, we
can state that there is direct relation between the number of mas-
tered skills and the diﬃculty of the instance. There is a similar re-
lation between the instance diﬃculty and the resource availability,
albeit less convincing. Often, we ﬁnd that the higher the number
of resources, the lower the average %GAP is for the group of in-
stances. A comparison of the project sizes revealed that the num-
ber of optimal and feasible solutions decreased with an increas-
ing number of activities. Nevertheless, for some groups the num-
ber of optimal solutions increased for larger projects (e.g. SP = 0 . 1 ,
SS = 0 . 5 and RA = 0 ), however in these cases the total number of
feasible solutions still decreased. Looking at the results for the GA,
we ﬁnd that these are very consistent with the results for CPLEX.
There are some groups for which there is a substantial difference
in %GAP. More speciﬁcally, projects in the groups with an SP = 0 . 1 ,
an SS = 0 . 5 or 1 and a low RA seem harder to solve for CPLEX for
all project sizes. However, we can state that the hardness of solv-
ing these instances does not vary drastically between a commercial
solver and a (meta-)heuristic approach.

Table 8 reveals that some parts of the feature space that were
not  considered  by  the  benchmark  datasets  are  diﬃcult  to  solve
(see Section 5.4 ). For example, instances with SP = 0 . 1 , SS = 0 and
RA = 1  and  instances  with  SS = 0 . 5  and  RA ≈ 0 . 5  are  reasonably
diﬃcult  and  left  unconsidered.  Moreover,  we  can  see  that  more
parallel instances with SS = 0 are fairly diﬃcult to solve to opti-
mality,  while  only  a  handful  of  instances  for  these  values  were
previously  generated.  From  Fig.  10  we  can  also  see  that  no  in-

stances for extreme values (e.g. SS = 0 & RA = 0 ) are generated in
the benchmark instances, which seem the most diﬃcult to solve
with both CPLEX and a meta-heuristic approach. Finally, this new
dataset also generates a lot of instances for high SP , high SS and
high RA values, but, as can be seen from the results in Table 8 ,
these instances are rather easy to solve with either a commercial
solver or a heuristic approach. However, some of these instances
that are fairly easy to solve for the MSRCPSP might become diﬃ-
cult when the instances are used for extended variants of the MSR-
CPSP.

From  the  previous  paragraph  we  gather  that  multiple  in-
stances for the MSRCPSP with varying multiskilledness and vary-
ing  workforce  size  have  not  been  studied,  which  could  provoke
new  methodological  implementations  different  from  the  current
state-of-the-art  approaches.  An  analysis  of  the  results  of  the  GA
for  this  group  of  instances  revealed  that  the  procedure  seemed
to  ﬁnd  equally  satisfactory  workforce  assignments  in  the  same
timeframe as for instances generated from other parameter values.
However, it could be interesting to see what the effect would be of
pre-processing or other techniques to deal with larger workforces.
Furthermore, we found that the genetic algorithm could run into
problems ﬁnding feasible resource assignments for certain activi-
ties when the number of skills and resources are at extreme val-
ues close to 0. This is because, for these instances the amount of
feasible resource assignments for activities are highly restricted.

SF-SS α -RA α Analysis: An analysis of the results for the other
parameters presented in this research is exhibited in Table 9 . The
results prove that the %GAP of CPLEX increases with the project

14

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Table 9
%Gap analysis for SF , SSα and RAα parameters.

SF

%OPT

%FNO

%Gap

0.25
0.5
0.75
1

92.8%
88.8%
82.8%
75.7%

3.1%
5.1%
9.8%
14.0%

5.0%
8.9%
14.7%
21.1%

SSα

0
0.5
1

%OPT

%FNO

%Gap

83.8%
85.2%
86.0%

8.4%
7.9%
7.8%

13.5%
12.3%
11.6%

RAα

0
0.5
1

%OPT

%FNO

%Gap

84.8%
85.2%
85.0%

8.1%
8.0%
8.0%

12.5%
12.3%
12.5%

Table 10
%Gap analysis for datasets of Section 5.5 .

Table 11
Parameter settings for the hard MSLIB4.

MSLIB1
MSLIB2
MSLIB3
MSLIB4

%OPT

83.0%
86.6%
84.5%
0.0%

%FNO

16.3%
8.1%
14.9%
93.8%

%Gap

10.3%
10.6%
9.4%
89.0%

skill factor SF . The more skill types that each activity requires the
harder it is to solve the instance. In the middle table we can see
the impact of the SSα on the diﬃculty of the instances. The impact
seems rather limited which is due to the fact that quite a few in-
stances in the dataset are solved to optimality which reduces the
difference  between  the  3  values  of  SSα.  For  certain  project  skill
strength values, the %GAP of the SSα can decrease with more than
20.0%  between  SSα = 0  and  SSα = 1 .  Workforces  with  a  greater
disparity  in  the  availability  of  the  different  skills  can  be  solved
more  easily  on  average.  The  impact  of  the  RAα on  the  %GAP  is
minimal.  As  a  result,  the  variability  in  breadth  of  the  resources
has little to no impact on the diﬃculty of the instance. A work-
force with a combination of single-skilled and completely-skilled
resources will not yield a substantially different makespan from a
workforce with resources of equal breadth if the number of mas-
tered skills remains equal.

Subset  Analysis:  The  top  three  rows  of  Table  10  report  the
%GAP analysis for the subsets created in Section 5.5 . These results
clearly show that a large part of these subsets are not so diﬃcult
to solve. Around 85% of the instances in each subset can be solved
to optimality in CPLEX within 1 minute. This is due to the rapid
decrease  in  instance  diﬃculty  for  increasing  SP  and  SS parame-
ters which are included in these sets. Nevertheless, we believe that
these subsets can still be utilised for various interesting research
purposes:

• MSLIB1 is a basic set with a moderately wide range of work-
forces and projects. The focus lies on workforce size and the
number of mastered skills in the workforce.

• MSLIB2 allows for research on larger projects with 60 and 90

activities.

• MSLIB3 is an extensive, structured set with all types of work-
forces in order to do detailed research on workforce compari-
son for projects.

However, due to these results, we decided to create one addi-
tional “hard” subset, which only focusses on the parts of the fea-
ture space that are not easily solved by CPLEX or the GA. This de-
cision was made in order to provide a satisfactory subset for re-
searcher that focus on creating fast and reliable algorithms for the
MSRCPSP.

Hard set Analysis: We establish a “hard” set (MSLIB4) by exam-
ining the %GAP of the individual instances. The set is composed of
5,0 0 0 “hard” instances of projects with 30 activities. The speciﬁcs
of this hard set are presented in Table 11 . This table shows that a
wide range of parameter values are considered among these 5,0 0 0
instances. More speciﬁcally, it only contains instances with SP  val-
ues of 0.1,0.3 and 0.5. However all other parameters are included
with their full range of values, which means that hard instances

Parameter
| N|
SP
SF
SS
RA
SSα
RAα
Total instances

MSLIB4 (hard)

30
{ 0 . 1 , 0 . 3 , 0 . 5 }
{ 0 . 25 , 0 . 5 , 0 . 75 , 1 }
{ 0 , 0 . 1 , 0 . 2 , 0 . 3 , 0 . 4 , 0 . 5 , 0 . 6 , 0 . 7 , 0 . 8 , 0 . 9 , 1 }
{ 0 , 0 . 2 , 0 . 4 , 0 . 6 , 0 . 8 , 1 }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
{ [0 , 0 . 33] , [0 . 33 , 0 . 66] , [0 . 66 , 1] }
5,000

can be generated for a wide spread of SS, RA , SSα and RAα values.
Of course, some particular values are more frequent than others
in this hard subset. The bottom row of Table 10 shows that not a
single instance of this set can be solved to optimality by CPLEX in
1 minute. For 93.8% of the instances a feasible, but no guaranteed
optimal solution was found. The resulting total average %GAP of all
instances in the subset is equal to 89.0%, which is a great increase
compared to the ﬁrst 3 MSLIB datasets.

• MSLIB4 is a set composed of the hardest instances with projects
of 30 activities. The purpose of this set is to test quality of so-
lution approaches from the literature.

6.2. Experimental analysis

6.2.1. Predictive power of parameters on instance hardness

In the previous section, we have presented the results of a ge-
netic algorithm and an exact solution procedure with CPLEX on the
generated instances. In this section, we will utilize the same results
to analyse the predictive power of the parameters on the hardness
of the generated instances. This analysis allows us to investigate
the inﬂuence of our workforce parameters on instance hardness.
In order to quantify the discriminatory power of our parameters,
we propose a regression tree based on the CHAID algorithm ( Kass,
1980 ) that produces a concise graph that can facilitate a priori es-
timations on the hardness of an instance based on its parameter
values. We use the %GAP of CPLEX as the dependent variable to ex-
press the hardness of the instances. The independent variables are
the parameters of Section 5 and the network parameter SP , with
all parameter settings shown in Table 4 . The dataset on which this
analysis is performed consists of all generated instances with the
complete parameter ranges that consist of 30 activities, resulting
in a total of 59,400 instances. We perform a split-sample valida-
tion by randomly creating a training set that consists of 5% of the
complete dataset, while the test set is made up of the other 95%.
Although a 5% training set is fairly small, taking into account the
substantial size of the dataset (59,400 instances) and factoring in
the number of classes and the input features of the independent
variables  the  training  set  of  2,970  instances  yields  satisfying  re-
sults. We have to note that this CHAID regression tree only shows
the hardness of instances that are being solved by CPLEX and other
solution approaches might show different results.

The CHAID algorithm starts off by splitting the total set of in-
stances into two or more subgroups using one of its independent
variables. An F -test is performed in order to determine the split-

15

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 11.  CHAID regression tree for the MSRCPSP.

ting (independent) variable as well as the splitting value that will
be  most  effective  in  reducing  the  variation  in  the  groups  of  in-
stances. The splitting variables and the split values with the low-
est  p-value  will  comprise  the  split  values  of  the  CHAID  regres-
sion. The main reason for using an F -test is that our dependent
variable  %GAP  is  continuous.  For  this  F -test,  we  use  a  signiﬁ-
cance  level α = 0 . 05 .  The  tested  hypothesis  is  the  null  hypothe-
sis  that  tests  whether  the  model  without  independent  variables
ﬁts  the  data  as  well  as  the  model  with  the  parameters.  After-
wards, the same process is performed for the created subgroups
until no more signiﬁcant subgroups can be created. An end node
in the CHAID regression tree is reached when no p-value is lower
than 0.05, which means that no signiﬁcant difference in variation
is  found.  Other  stopping  criteria  are  that  the  minimum  number
of instances per parent node in the CHAID regression tree is set
at 50, per child node it is set at 15 and the maximum depth is
equal to 4.

Fig. 11 displays the CHAID regression tree for instances of the
MSRCPSP  with  a  total  of  47  nodes,  30  of  which  are  end  nodes.
Each square node in the tree represents a split value of the men-
tioned independent variable, each diamond node represents an end
node. In the legend below the regression tree, we provide the aver-
age %GAP and the standard deviation of the subgroup of instances
that coincide with the end node. In the CHAID regression tree of

Fig. 11 the SP , SF , SS, SSα and RA are included independent vari-
ables. Of these the SP , SF  and SS are the highest inﬂuencing inde-
pendent parameters.

• The serial-parallel network indicator value SP  has a high im-
pact on the hardness of the instances, which is why it is utilised
as the ﬁrst splitting variable. From the legend below Fig. 11 , this
predictive analysis shows that instances with lower SP  values
are more likely to be harder. It is conﬁrmed in previous litera-
ture that the structure of the network is known to inﬂuence the
hardness of project scheduling instances. For more information
on the impact of SP  on the hardness of project scheduling in-
stances, we refer the reader to Vanhoucke et al. (2008) .

• The project skill factor SF  studies the impact of the size of the
skill requirements of the instance hardness. The CHAID regres-
sion tree predicts that instances with higher SF  values will be
harder to solve, as can be seen by the increasing %GAP in end
nodes 1 to 4 and end nodes 5 to 8.

• The project skill strength SS has substantial predictive power
for  the  hardness  of  MSRCPSP  instances.  A  lower  number  of
available skills in the instance (i.e. a low SS) seems to correlate
with high %GAP values.

• The  skill  strength  variability  SSα only  appears once  in the
CHAID regression tree. Therefore, we can state the disparity in

16

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Fig. 12.  Impact of parameters on project makespan: (a) SS, (b) RA , (c) % of multi-skilled resources in the workforce.

skill availability is not a good measurement to predict to hard-
ness of instances.

• The impact of the resource availability RA is limited because
its range is highly dependent on the SS. If the SS is low, then
the number of available skills will be low. In that case, the im-
pact of the RA is minimal since the number of possible work-
force sizes will be small and their range will be narrow. If the
SS is high, then there will be a high number of skills and the
RA can have a larger impact on the instance hardness. In the
CHAID regression tree, we can see that the SF  has an impact
on the subgroups with low SS while RA has an impact on the
subgroups with high SS.

• The resource availability variability RAα is not included in the
CHAID regression tree, which means that the multiskilledness
of the workforce has little to no impact on the hardness of the
instance.

makespan is only affected by the number of skills, but how they
are divided over the resources has no impact. As long as the num-
ber of mastered skills remains the same, the workforce can be both
single-skilled or completely-skilled without inﬂuencing the project
makespan.

Multi-skilling:  Finally,  we  investigated  what  the  impact is  of
the  number  of  multi-skilled  resources  in  the  workforce  on  the
makespan.  To  calculate  the  percentage  of  multi-skilled  resources
in a workforce, we use the deﬁnition of multi-skilled resources as
presented in Section 2 , namely, a resource is multi-skilled if it mas-
ters 2 or more skills. The results reveal that the lower the % of
multi-skilled workers is, the higher the makespan is (see graph (c)
of Fig. 12 ). Therefore, we can state that multi-skilled workforces
have a positive impact on the makespan in comparison to single-
skilled workforces. These results are also conﬁrmed as being sig-
niﬁcant through statistical regression.

6.2.2. Impact of parameters on makespan

7. Conclusion

Since our dataset spans the full range of complexity, this sec-
tion presents an illustrative experimental analysis that shows the
impact of the characteristics and the size of a multi-skilled work-
force on the makespan of the project. Similar to the CHAID regres-
sion, the analysis in this section is performed on all instances of 30
activities (59,400 instances), however in this case the results of the
GA are studied. Below, we use a statistical regression to analyse the
impact of three workforce parameters: (1) project skill strength SS,
(2) resource availability RA , (3) multi-skilling in the workforce. For
each parameter, we test the null hypothesis, i.e. that the parame-
ter has no impact on the makespan. The signiﬁcance level for this
regression is set α = 0 . 05 . If the  p-value < α, we can reject the
null hypothesis and are sure that the parameter has a signiﬁcant
impact on the makespan.

Number of Mastered Skills: The ﬁrst analysis deals with the
amount of mastered skills that should be part of the total work-
force depending on the type of project. To analyse this, we dis-
regard the resources and only study the total number of mastered
skills. From graph (a) of Fig. 12 , we found that from a certain num-
ber of mastered skills the makespan does not improve any longer,
while having additional available skills will deﬁnitely increase the
cost. The results indicate that the amount of skills should be lower
than 60% of the total skill requirement as can be seen in this graph.
All  types  of  workforces  with  a  number  of  mastered  skills  lower
than this 60% can be optimal depending on a particular deadline,
budget or other inﬂuencing factors. We performed a statistical re-
gression that assured that this downward trend for increasing SS is
indeed signiﬁcant.

Workforce Size: Next, we study the size of the workforce using
the resource availability RA . More concretely, we examine how big
a workforce should be in number of resources. The results in graph
(b)  of  Fig.  12  display  that  the  number  of  resources  in  a  multi-
skilled workforce has a lower impact on the ﬁnal makespan than
the  number  of  mastered  skills  in  a  workforce.  Statistical  regres-
sion showed that there is no signiﬁcant relation between the num-
ber of resources and the ﬁnal makespan of the project. Hence, the

This paper studies the MSRCPSP, which deals with the schedul-
ing of project activities and the assignment of the multi-skilled re-
sources. This problem extends the RCPSP by introducing skill re-
quirements  and  multi-skilled  resources  constraints.  For  the  pur-
pose  of  creating  a  good  baseline  for  future  research  in  multi-
skilled projects, this paper contributed to the multi-skilled project
scheduling literature in several ways. First, this paper proposes a
classiﬁcation  scheme  that  extends  the  work  of  Herroelen  et  al.
(1999) for multi-skilled project scheduling research. Second, a data
generator procedure is presented with multiple new multi-skilled
parameters.  Several  datasets  with  varying  purposes,  which  are
available to the public, have been generated using this procedure.
This paper shows that these datasets incorporate parts of the fea-
ture space that were previously left unconsidered in the literature.
Third, 7 empirical projects and several derivative instances are col-
lected  and  are  also  made  available.  These  empirical  projects  are
used to guarantee the validity and relevance of our data genera-
tor. Last, computational experiments and managerial insights have
been analysed and explained that contribute to the understanding
of the desired multi-skilled workforce characteristics in projects.

The future research perspectives are fourfold. A ﬁrst research
perspective is to develop new exact and heuristic algorithms for
the MSRCPSP and its extensions. These new solution approaches
can be tested and compared on the dataset presented in this pa-
per seeing that it includes new parts of the feature space that were
previously left unconsidered in benchmark datasets. Moreover, the
new instances can be extended in a straightforward manner to deal
with extensions of the MSRCPSP with hierarchical skills such as the
ones explained in the ﬁeld α6 of our classiﬁcation. Another inter-
esting research direction is to verify whether the current state-of-
the-art approaches are as qualitative for the new instances in this
dataset as they are for the previously available instances. Next, a
stochastic approach to scheduling problems has been researched
for the RCPSP, but the stochastic version of the MSRCPSP has not
been studied frequently. Since this paper purely looks at the deter-

17

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

ministic side of the MSRCPSP, a clear future research perspective is
to study the impact of stochasticity on the MSRCPSP. Finally, based
on the framework in this paper, new empirical data instances and
empirical validation can be done in the future for project schedul-
ing problems with multi-skilled resources.

Acknowledgments

We acknowledge the support provided by the Nationale Bank
van Belgi Ƚ (NBB) and the Bijzonder Onderzoeksfonds (BOF) for the
project, under contract number BOF12GOA021 .

The computational resources (Stevin Supercomputer Infrastruc-
ture)  and  services  used  in  this  work  were  provided  by  the  VSC
(Flemish Supercomputer Center), funded by Ghent University, FWO
and the Flemish Government - department EWI.

Supplementary material

Supplementary  material  associated  with  this  article  can  be

found, in the online version, at doi: 10.1016/j.ejor.2022.05.049 .

References

Afshar-Nadjaﬁ, B. (2020). Multi-skilling in scheduling problems: A review on mod-
els, methods and applications. Computers & Industrial Engineering , 107004 .
Almeida, B., Correia, I., & Saldanha-da Gama, F. (2015). An instance generator for
the multi-skill resource-constrained project scheduling problem. Faculdade de
Ciências da Universidade de Lisboa-Centro de Matemática, Aplicações Fundamentais
e Investigação Operacional .

Almeida, B. F., Correia, I., & Saldanha-da Gama, F. (2016). Priority-based heuristics
for the multi-skill resource constrained project scheduling problem. Expert Sys-
tems with Applications, 57 , 91–103 .

Almeida, B. F., Correia, I., & Saldanha-da Gama, F. (2019). Modeling frameworks
for the multi-skill resource-constrained project scheduling problem: A theoreti-
cal and empirical comparison. International Transactions in Operational Research,
26 (3), 946–967 .

Alvanchi, A., Lee, S., & Abou Rizk, S. M. (2012). Dynamics of workforce skill evolution
in construction projects. Canadian Journal of Civil Engineering, 39 (9), 1005–1017 .
Avramidis, A. N., Chan, W., Gendreau, M., L’ecuyer, P., & Pisacane, O. (2010). Op-
timizing daily agent scheduling in a multiskill call center. European Journal of
Operational Research, 200 (3), 822–832 .

Bellenguez, O., & Néron, E. (2004). Lower bounds for the multi-skill project schedul-
ing problem with hierarchical levels of skills. In International conference on the
practice and theory of automated timetabling (pp. 229–243). Springer .

Bellenguez, O., & Néron, E. (2007). A branch-and-bound method for solving multi-
-skill project scheduling problem. RAIRO-Operations Research, 41 (2), 155–170 .
Blazewicz, J., Lenstra, J. K., & Kan, A. R. (1983). Scheduling subject to resource con-
straints: classiﬁcation and complexity. Discrete Applied Mathematics, 5 (1), 11–24 .
Brualdi, R. A. (1980). Matrices of zeros and ones with ﬁxed row and column sum

vectors. Linear Algebra and its Applications, 33 , 159–231 .

Cai, X., & Li, K. N. (20 0 0). A genetic algorithm for scheduling staff of mixed skills
under multi-criteria. European Journal of Operational Research, 125 (2), 359–369 .
Certa, A., Enea, M., Galante, G., & Manuela La Fata, C. (2009). Multi-objective human
resources allocation in r&d projects planning. International Journal of Production
Research, 47 (13), 3503–3523 .

Chen, R., Liang, C., Gu, D., & Leung, J. Y. (2017). A multi-objective model for mul-
ti-project scheduling and multi-skilled staff assignment for it product develop-
ment considering competency evolution. International Journal of Production Re-
search, 55 (21), 6207–6234 .

Chen, R., Liang, C., Gu, D., & Zhao, H. (2020). A competence-time-quality schedul-
ing model of multi-skilled staff for it project portfolio. Computers & Industrial
Engineering, 139 , 106183 .

Chen,  W.-N.,  &  Zhang,  J.  (2012).  Ant  colony  optimization  for  software  project
scheduling and staﬃng with an event-based scheduler. IEEE Transactions on
Software Engineering, 39 (1), 1–17 .

Correia, I., Lampreia-Lourenço, L., & Saldanha-da Gama, F. (2012). Project schedul-
ing with ﬂexible resources: formulation and inequalities. OR Spectrum, 34 (3),
635–663 .

Dang Quoc, H., Nguyen Doan, C., Xiong, N., et al., (2020). Effective evolutionary al-
gorithm for solving the real-resource-constrained scheduling problem. Journal of
Advanced Transportation, 2020 .

De Bruecker, P., Beliën, J., Van den Bergh, J., & Demeulemeester, E. (2018). A three-
-stage mixed integer programming approach for optimizing the skill mix and
training schedules for aircraft maintenance. European Journal of Operational Re-
search, 267 (2), 439–452 .

De Bruecker, P., Van den Bergh, J., Beliën, J., & Demeulemeester, E. (2015). Workforce
planning incorporating skills: State of the art. European Journal of Operational
Research, 243 (1), 1–16 .

Drezet, L.-E., & Billaut, J. C. (2008). A project scheduling problem with labour con-
straints and time-dependent activities requirements. International Journal of Pro-
duction Economics, 112 (1), 217–225 .

Felberbauer, T., Gutjahr, W. J., & Doerner, K. F. (2019). Stochastic project manage-
ment: Multiple projects with multi-skilled human resources. Journal of Schedul-
ing, 22 (3), 271–288 .

Fırat, M., & Hurkens, C. A. (2012). An improved MIP-based approach for a multi-skill

workforce scheduling problem. Journal of Scheduling, 15 (3), 363–380 .

Hartmann, S., & Briskorn, D. (2010). A survey of variants and extensions of the re-
source-constrained project scheduling problem. European Journal of Operational
Research, 207 (1), 1–14 .

Hartmann, S., & Briskorn, D. (2021). An updated survey of variants and extensions
of the resource-constrained project scheduling problem. In European journal of
operational research .

Hegazy, T., Shabeeb, A. K., Elbeltagi, E., & Cheema, T. (20 0 0). Algorithm for schedul-
ing with multiskilled constrained resources. Journal of Construction Engineering
and Management, 126 (6), 414–421 .

Hematian, M., Seyyed Esfahani, M. M., Mahdavi, I., Mahdavi-Amiri, N., & Reza-
eian, J. (2020). A multiobjective integrated multiproject scheduling and mul-
tiskilled workforce assignment model considering learning effect under uncer-
tainty. Computational Intelligence, 36 (1), 276–296 .

Herroelen, W., Demeulemeester, E., & De Reyck, B. (1999). A classiﬁcation scheme

for project scheduling. In Project scheduling (pp. 1–26). Springer .

Herroelen, W., & Leus, R. (2005). Project scheduling under uncertainty: Survey and
research potentials. European Journal of Operational Research, 165 (2), 289–306 .
Javanmard, S., Afshar-Nadjaﬁ, B., & Niaki, S. T. A. (2017). Preemptive multi-skilled
resource investment project scheduling problem: Mathematical modelling and
solution approaches. Computers & Chemical Engineering, 96 , 55–68 .

Kass, G. V. (1980). An exploratory technique for investigating large quantities of cat-
egorical data. Journal of the Royal Statistical Society: Series C (Applied Statistics),
29 (2), 119–127 .

Kolisch, R., & Heimerl, C. (2012). An eﬃcient metaheuristic for integrated scheduling
and staﬃng it projects based on a generalized minimum cost ﬂow network.
Naval Research Logistics, 59 (2), 111–127 .

Kolisch, R., Sprecher, A ., & Drexl, A . (1995). Characterization and generation of a
general class of resource-constrained project scheduling problems. Management
Science, 41 (10), 1693–1703 .

Labro, E., & Vanhoucke, M. (2008). Diversity in resource consumption patterns and
robustness of costing systems to errors. Management Science, 54 (10), 1715–1730 .
Liu, S.-S., & Wang, C. J. (2012). Optimizing linear project scheduling with multi-

-skilled crews. Automation in Construction, 24 , 16–23 .

Maghsoudlou, H., Afshar-Nadjaﬁ, B., & Niaki, S. T. A. (2016). A multi-objective inva-
sive weeds optimization algorithm for solving multi-skill multi-mode resource
constrained project scheduling problem. Computers & Chemical Engineering, 88 ,
157–169 .

Maghsoudlou, H., Afshar-Nadjaﬁ, B., & Niaki, S. T. A. (2019). Preemptive multi-skilled
resource constrained project scheduling problem with hard/soft interval due
dates. RAIRO-Operations Research, 53 (5), 1877–1898 .

Maghsoudlou, H., Afshar-Nadjaﬁ, B., & Niaki, S. T. A. (2017). Multi-skilled project
scheduling with level-dependent rework risk; three multi-objective mechanisms
based on cuckoo search. Applied Soft Computing, 54 , 46–61 .

Montoya,  C.,  Bellenguez-Morineau,  O.,  Pinson,  E.,  &  Rivreau,  D.  (2014).
Branch-and-price  approach  for  the  multi-skill  project  scheduling  problem.
Optimization Letters, 8 (5), 1721–1734 .

Myszkowski, P., Skowro ´nski, M., Olech, L., & O ´slizło, K. (2015). Hybrid ant colony op-
timization in solving multi-skill resource-constrained project scheduling proble.
Soft Computing, 19 (12), 3599–3619 .

Najafzad, H., Davari-Ardakani, H., & Nemati-Lafmejani, R. (2019). Multi-skill project
scheduling problem under time-of-use electricity tariffs and shift differential
payments. Energy, 168 , 619–636 .

Néron, E. (2002). Lower bounds for the multi-skill project scheduling problem.
In Proceeding of the eighth international workshop on project management and
scheduling (pp. 274–277) .

Othman, S. B., Hammadi, S., & Quilliot, A. (2015). Multi-objective evolutionary for
multi-skill health care tasks scheduling. IFAC-PapersOnLine, 48 (3), 704–709 .
Othman,  S.  B.,  Zgaya,  H.,  Hammadi,  S.,  Quilliot,  A.,  Martinot,  A.,  &  Re-
nard, J. M. (2016). Agents endowed with uncertainty management behaviors to
solve a multiskill healthcare task scheduling. Journal of Biomedical Informatics,
64 , 25–43 .

Polo-Mejía, O., Artigues, C., Lopez, P., & Basini, V. (2019). Mixed-integer/linear and
constraint programming approaches for activity scheduling in a nuclear re-
search facility. International Journal of Production Research , 1–18 .

Snauwaert, J., & Vanhoucke, M. (2021). A new algorithm for resource-constrained
project scheduling with breadth and depth of skills. European Journal of Opera-
tional Research, 292 (1), 43–59 .

Valls, V., Pérez, A., & Quintanilla, S. (2009). Skilled workforce scheduling in service

centres. European Journal of Operational Research, 193 (3), 791–804 .

Van Eynde, R., & Vanhoucke, M. (2022). New summary measures and datasets for
the multi-project scheduling problem. European Journal of Operational Research,
299 (3), 853–868 .

Vanhoucke, M., Coelho, J., Debels, D., Maenhout, B., & Tavares, L. V. (2008). An eval-
uation of the adequacy of project network generators with systematically sam-
pled networks. European Journal of Operational Research, 187 (2), 511–524 .

Yannibelli,  V.,  &  Amandi,  A.  (2011).  A  knowledge-based  evolutionary  assistant
to software development project scheduling. Expert Systems with Applications,
38 (7), 8403–8413 .

18

J. Snauwaert and M. Vanhoucke

European Journal of Operational Research 307 (2023) 1–19

Yannibelli, V., & Amandi, A. (2013). Hybridizing a multi-objective simulated anneal-
ing algorithm with a multi-objective evolutionary algorithm to solve a multi-
-objective project scheduling problem. Expert Systems with Applications, 40 (7),
2421–2434 .

Young, K. D., Feydy, T., & Schutt, A. (2017). Constraint programming applied to the
multi-skill project scheduling problem. In International conference on principles
and practice of constraint programming (pp. 308–317). Springer .

Zabihi, S., Kahag, M. R., Maghsoudlou, H., & Afshar-Nadjaﬁ, B. (2019). Multi-objective
teaching-learning-based meta-heuristic algorithms to solve multi-skilled project
scheduling problem. Computers & Industrial Engineering, 136 , 195–211 .

Zhu, L., Lin, J., Li, Y.-Y., & Wang, Z. J. (2021). A decomposition-based multi-objective
genetic programming hyper-heuristic approach for the multi-skill resource con-
strained project scheduling problem. In Knowledge-based systems (p. 107099) .

19

