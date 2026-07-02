Applied Soft Computing Journal 171 (2025) 112776

Contents lists available at ScienceDirect

Applied Soft Computing

journal homepage: www.elsevier.com/locate/asoc

A priority rule heuristic for the multi-skilled resource-constrained project
scheduling problem

Guillaume Vermeire a
a Ghent University, Tweekerkenstraat 2, 9000 Gent, Belgium
b Vlerick Business School, Reep 1, 9000 Gent, Belgium
c University College London, Gower Street, London WC1E 6BT, United Kingdom

, Mario Vanhoucke a,b,c

,∗

A R T I C L E I N F O

A B S T R A C T

Keywords:
Project scheduling
Multi-skilled resources
Priority rules
Heuristic
Resource assignment

This research presents a priority rule heuristic approach for the multi-skilled resource-constrained project
scheduling problem. The approach is based on a parallel schedule generation scheme which includes a new
resource assignment procedure. The scheme combines three types of priority rules in order to schedule activities
and assign resources to the skill requirements of these activities. In computational experiments, skill- and
resource rule combinations are evaluated and selected based on two metrics using a Pareto Front approach.
These rule combinations are then integrated with various activity priority rules after which their solution
quality is evaluated. The heuristic approach and the selected rules are then employed to solve all project
instances of the MSLIB dataset. It is shown that, on average, the presented approach is able to obtain solutions
with a comparable quality to the solution quality of a meta-heuristic procedure from literature. Additionally,
new best known solutions are obtained for the MSLIB dataset. The practical applicability of the heuristic is
validated by solving empirical project instances.

1.  Introduction

The  resource-constrained  project  scheduling  problem  (RCPSP)
stands out as one of the most investigated problems in the context of
project scheduling. The core of this problem revolves around finding
start-and finishing times of project activities that are subject to prece-
dence and resource constraints. The objective of the RCPSP involves
the  minimization  of  the  project  makespan.  Variants  of  this  problem
focus on the optimization of other project-related objectives such as
the  net-present-value,  cost,  or  numerous  others.  In  recent  decades,
many extensions to the RCPSP have been proposed in an attempt to
make it more applicable to real-life situations. One of these extensions
describes resources as human workers that are able to master one or
multiple skills. This multi-skilled resource constrained project scheduling
problem (MSRCPSP) finds application in sectors involving human labor
or versatile machines within project environments. In contrast to the
RCPSP, activities in the MSRCPSP have a requirement for skills instead
of a direct requirement for resources. Therefore, it is necessary to not
only assign resources on activities but also to decide on which specific
skill these resources will be deployed.

In the literature, several solution methodologies have been proposed
to solve project instances for the MSRCPSP. These methodologies range
from simple and fast single-pass heuristics to more advanced but slower

multi-pass meta-heuristics. As the MSRCPSP introduces extra intricacies
to the RCPSP, the possibility of obtaining optimal solutions through
exact methods is inherently constrained by the instance size. Therefore
the development of efficient and fast heuristic procedures that produce
high-quality solutions is of relevance. This research introduces a new
heuristic  procedure  to  solve  project  instances  of  the  MSRCPSP.  The
procedure is based on various types of priority rules and a schedule
generation scheme. An extensive analysis is provided on existing and
newly developed priority rules and their ability in generating solutions
of high quality for the MSRCPSP. Well performing priority rule com-
binations are selected based on their solution quality and employed to
solve a benchmark dataset for which the rule combinations obtain new
best-known solutions.

The remainder of this paper is organized as follows. In Section 2
the relevant literature for the RCPSP and the MSRCPSP is provided.
In  Section 3,  the  problem  descriptions  for  four  different  MSRCPSP
formulations  are  discussed.  In  Section 4,  the  heuristic  approach  is
explained, describing the activity scheduling and resource assignment
procedures. In Section 5, computational experiments are presented and
analyzed. In Section 6 the results are discussed and the methodology
is implemented on a case study. Finally, in Section 7, conclusions are
drawn and future research paths are highlighted.

∗ Correspondence to: Faculty of Economics and Business Administration, Ghent University, Tweekerkenstraat 2, 9000 Ghent, Belgium.

E-mail addresses: guillaume.vermeire@ugent.be (G. Vermeire), mario.vanhoucke@ugent.be (M. Vanhoucke).

https://doi.org/10.1016/j.asoc.2025.112776
Received 21 February 2024; Received in revised form 29 November 2024; Accepted 12 January 2025
Available online 1 February 2025
1568-4946/© 2025 Elsevier B.V. All rights are reserved, including those for text and data mining, AI training, and similar technologies.

G. Vermeire and M. Vanhoucke

2.  Relevant literature

In  this  section  the  relevant  literature  for  the  RCPSP,  MSRCPSP,
solution procedures and datasets is discussed. In Table 1 an overview of
the considered literature can be found which focuses on the respective
solution procedure and which dataset the research considers.

The resource-constrained project scheduling problem (RCPSP) is a
well studied problem in the literature. It considers a project existing
out of several activities where each activity requires a fixed amount of
resources to be completed. In order to solve the RCPSP, each activity
should receive a start time and finish time while being subject to certain
precedence- and resource constraints. The problem is proven to be NP-
hard by Blazewicz et al. [1]. Given the complex nature of the RCPSP,
a multitude of solution approaches have been developed. These range
from fast schedule generation methods that employ heuristic priority
rules,  to  more  elaborate  meta-heuristic  procedures  such  as  genetic
algorithms (GA), scatter search (SS), tabu-search (TS), and many more.
In  the  literature,  the  use  of  priority  rules  to  solve  RCPSP  instances
dates far back. Kolisch [2] reviewed priority rules for the RCPSP and
provided  insight  in  the  relative  advantage  of  these  rules,  discussing
that they provide a fast and good, although not necessarily optimal
solution. A more recent study of Guo et al. [3] developed a prediction
model to select the best performing priority rule for a given project
instance based on a decision tree approach. Ðumić and Jakobović [4]
created ensembles of priority rules that can be used by the algorithm
of Ðumić et al. [5] to improve the solution quality of priority rules cre-
ated by genetic programming. A hyper-heuristic genetic programming
method was developed in the study of Luo et al. [6] to create priority
rules that outperform the traditional rules. These studies underline the
scope  and  possible  applications  of  priority  rules  when  developing  a
project scheduling algorithm. For an in-depth exploration of existing
priority rule heuristics, the reader is encouraged to consult [2,7]. For
an overview of meta-heuristic solution procedures for the RCPSP, the
reader is referred to Pellerin et al. [8].

Numerous  variants  and  extensions  have  been  developed  for  the
RCPSP to enhance its practical relevance. For an extensive overview
see [9]. A particular extension is the multi-skilled RCPSP (MSRCPSP),
in which renewable resources are considered to be human workers that
are able to master one or multiple skills out of a set of available skills.
Activities  no  longer  require  a  number  of  anonymous  resources,  but
require resources that master specific skills to be completed. In this
problem,  skills  represent  the  link  between  the  activity  requirements
and the resources. The objective of the MSRCPSP is to minimize the
project makespan, although various other objectives are described in
the literature. Néron [10] was the first to introduce skill-characterized
resources  in  the  classical  RCPSP.  Furthermore.  Bellenguez-Morineau
and Néron [11] expanded the scope of the MSRCPSP by incorporating
multi-skilled resources with hierarchical skill levels. Correia et al. [12]
provided proof that the MSRCPSP is an NP-hard problem. Snauwaert
and Vanhoucke [13] presented a classification scheme that allows the
structured representation of the MSRCPSP and variants of this problem.
This  scheme  was  used  by  Snauwaert  and  Vanhoucke  [14]  who  pre-
sented mathematical formulations and classifications for the classical
MSRCPSP and six variants. The classical MSRCPSP and three of these
variants will be studied in this research. For an extensive overview of
articles on the subject of multi-skilled scheduling problems, the reader
is referred to Afshar-Nadjafi [15]. From these articles, a subset is chosen
which is based on the use of priority rules in their respective solution
methodology. The selected articles are then discussed in the following.
As  the  MSRCPSP  is  an  extension  of  the  RCPSP,  heuristic  proce-
dures,  often  using  a  schedule  generation  scheme  and  priority  rules,
provide a feasible solution quickly. Skowronski et al. [20] tested the
solution-quality  of  scheduling  priority  rules  for  the  makespan  and
cost  objective  of  MSRCPSP  instances.  Almeida  et  al.  [24]  provided
a parallel-schedule generation scheme (PSGS) that combines priority
rules,  resource  weights  and  activity  grouping  to  generate  a  feasible

Applied Soft Computing 171 (2025) 112776

project  schedule.  The  resource  assignment  in  this  PSGS  is  based  on
a minimum cost network flow problem which uses resource weights
as  costs  in  the  network.  This  allowed  the  researchers  to  effectively
prioritize resources for assignment purposes while prioritizing activities
for scheduling purposes. Using the same assignment approach, Almeida
et  al.  [26]  presented  a  serial-schedule  generation  scheme  (SSGS)  to
solve the MSRCPSP. Yu et al. [28] constructed a two-stage algorithm to
solve a multi-project version of the MSRCPSP. The solution procedure
creates a project schedule based on activity priority rules and then as-
signs staff to the activities based on a resource priority rule. As priority
rule heuristics utilize a single-pass solution approach, the quality of
their solution is limited. Numerous research studies go further beyond
these simple rules, focusing on multi-pass procedures. These sophisti-
cated algorithms can improve the initial solutions derived from priority
rules as described in [20]. The quality of initial solutions depends on
the used rules and how well these perform on the considered data. This
implies the importance of research on priority rules as selecting the best
rule given the project data may have a large impact on the performance
of the considered solution approach [3].

Bellenguez-Morineau and Néron [16] presented a branch-and-bound
(B&B) algorithm to minimize the makespan of MSRCPSP project in-
stances. The algorithm uses a greedy method based on priority rules to
determine upper bounds. Gutjahr et al. [17] considered a multi-project
variant of the MSRCPSP for which the authors provide a nonlinear MIP
formulation which, in certain cases, can be approximated by a linear
MIP formulation. A greedy heuristic is used for the activity scheduling
and resource assignment, while two meta heuristic procedures are used
for the project selection. Yannibelli and Amandi [18] presented a multi-
objective evolutionary algorithm (EA) to solve a multi project variant
of the MSRCPSP. Yannibelli and Amandi [19] proposed a hybrid meta-
heuristic approach to solve a multi-objective extension of the MSRCPSP
which considers skill levels. The multi-objective EA included a SA as an
exploration process. The procedure of Yannibelli and Amandi [18] was
used to generate initial solutions in which random priorities were given
to activities and resources. Nie et al. [21] developed a cuckoo search
(CS) algorithm for a multi-skilled workforce scheduling problem. This
algorithm uses a priority coding scheme in combination with a SSGS to
schedule activities for the makespan and cost objectives. Myszkowski
et al. [22] presented a hybrid ant colony optimization (ACO) approach
to  solve  the  MSRCPSP.  The  algorithm  combines  heuristic  priority
rules for project scheduling with an ACO and a modified pheromone
update methodology. Zheng et al. [23] proposed a knowledge-based
multi-objective  fruit  fly  optimization  algorithm  (MOFOA)  to  tackle
the  MSRCPSP  for  the  makespan  objective.  They  split  the  problem,
defining task sequencing and resource assigning as subproblems of the
MSRCPSP. Additionally three search mechanisms were implemented to
enhance the exploration of the search space. In this research, initial
solutions for the algorithm where constructed using random priority or-
der for both activity scheduling and resource assignment. Maghsoudlou
et  al.  [25]  presented  three  cuckoo  search  algorithms  to  solve  a  bi-
objective MSRCPSP to minimize the total cost and rework probability of
the project. Almeida et al. [26] developed a biased random-key genetic
algorithm (BRKGA) to solve MSRCPSP instances. The BRKGA is able to
select 4 different scheduling methods based on a SSGS or a PSGS with
forward- or backward scheduling. Priority values of both the activities
and resources were included in the genes of the BRKGA. Snauwaert
and Vanhoucke [27] proposed a hybrid genetic algorithm to solve the
MSRCPSP with breadth and depth of resources and variable activity
durations. In their problem definition, the depth of assigned resources
has an impact on the processing time of activities. Their Hybrid-GA
used problem-specific local searches which are based on the priority
order of activities and resources. In Table 1, the previous described
studies are displayed which deal with multi-skilled resources in project
scheduling problems. The table displays the solution approach used in
each study, some specifications of how priority rules are implemented,
and the used dataset.

2

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Data

Modelinga

Table 1
Overview of the relevant literature.
Author(s)
Néron [10]
Bellenguez-Morineau and Néron [11]
Bellenguez-Morineau and Néron [16]
Gutjahr et al. [17]
Correia et al. [12]
Yannibelli and Amandi [18]
Yannibelli and Amandi [19]
Skowronski et al. [20]
Nie et al. [21]
Myszkowski et al. [22]
Zheng et al. [23]
Almeida et al. [24]
Maghsoudlou et al. [25]
Almeida et al. [26]
Snauwaert and Vanhoucke [27]
Yu et al. [28]
a LP = Linear Programming; IP = Integer Programming; MIP = Mixed-Integer Programming; MILP = Mixed-Integer Linear Programming.
b LB = Lower Bound; TS = Tabu Search; B&B = Branch and Bound; SA = Simulated Annealing; EA = Evolutionary Algorithm; CS = Cuckoo Search; ACO = Ant Colony Optimization;
MOFOA = Multi-Objective Fruit-fly Optimization Algorithm; PSGS = Parallel Schedule Generation Scheme; SSGS = Serial Schedule Generation Scheme; BRKGA = Biased Random-Key
Genetic Algorithm; GA = Genetic Algorithm.

Priority rule use
–
Initial solution
Upperbounds
Activity scheduling, resource assignment
–
–
Initial solution
Activity scheduling
Activity scheduling
Project scheduling
Initial solution
Activity scheduling, resource assignment
–
Activity scheduling, resource assignment
Local searches
Activity scheduling, resource assignment

–
Own (PSPLIB)
Own
Own (case study)
Own (PSPLIB)
Own (PSPLIB)
Yannibelli and Amandi [18]
Own (case study)
–
Own (case study)
iMOPSE
Correia et al. [12]/Own
Own
Correia et al. [12]/Own
Own (RanGen)
MPSPLIB

Solving algorithmb
Lower bound
Lower bound, TS
B&B
Greedy heuristic
Two-phase heuristic
EA
SA, EA
Heuristic
Cuckoo Search
Hybrid-ACO
MOFOA
PSGS
Cuckoo Search
SSGS, BRKGA
Hybrid-GA
Two-phase heuristic

LP
LP
IP
Nonlinear MIP
MILP
–
–
–
–
–
–
Correia et al. [12]
–
Correia et al. [12]
–
–

To test solution approaches for the MSRCPSP, there are benchmark
data-instances and instance generators available in literature which can
be used to evaluate the quality of the solution procedure. Wang et al.
[29]  designed  a  project-instance  generator  for  scheduling  problems
with multi-skilled workforce constraints. These authors researched the
impact of a variety of parameters, such as network complexity and a
skill factor coefficient, on the computational difficulty of solving an
instance for the MSRCPSP. Almeida et al. [30] provided an instance
generator for the MSRCPSP with the goal of making a comprehensive
set  of  benchmark  instances  which  can  easily  be  extended  to  other
variants or extensions of the problem. Myszkowski et al. [31] created
a  benchmark  dataset  based  on  real–world  instances,  received  from
the  Volvo  IT  Department  in  Wroclaw.  The  artificial  dataset  called
iMOPSE,  contains 36 instances  involving  projects  with 100 and 200
activities, 9 or 15 different skills, and a number of resources. These
parameters  preserve  a  constant  average  resource  load  and  average
task relations ratio for a given project instance. This dataset contains
several instances that were also included in the research of Skowron-
ski  et  al.  [32],  Skowronski  and  Myszkowski  [33],  Skowronski  et  al.
[20], and Myszkowski and Laszczyk [34]. Snauwaert and Vanhoucke
[13]  provide  a  publicly  available  dataset  containing  instances  with
renewable multi-skilled resources. This data set, called MSLIB, contains
a wide variety of project instances divided into five subsets, four of
which are artificially generated, while the fifth one contains empirical
data.  Best-known  solutions  (BKS)  for  all  instances,  and  for  multiple
MSRCPSP  variants  have  been  made  publicly  available.  The  MSLIB
project instances will play an essential role in the research presented
in this paper.

3.  Problem description

In the MSRCPSP, a project network is represented by a topologi-
cally ordered acyclic activity-on-the-node network 𝐺 = (𝑁 , 𝐴). In this
network, 𝑁 = {0, … , 𝑛+ 1} is the set of nodes in the graph that represent
activities in the project. In total, |𝑁| activities are considered, including
a dummy start- and end-node, and 𝑛 real project activities. Each project
activity 𝑖 has a standard processing time 𝑝𝑖, which is predefined and
cannot  be  pre-empted. 𝐴 is  the  set  of  arcs  that  represent  a  finish–
start precedence relationship between the activities. The relationship
between these activities is considered to have a time-lag of zero. The
multi-skilled workforce is specified by the resource-set 𝑅 = {1, … , |𝑅|}.
All resources master one or multiple skills which are defined by the
skill-set 𝑆 = {1, … , |𝑆|}. The mastered skills of the resources can vary
across the workforce. Each of the activities 𝑖 ∈  {1, … , 𝑛}, has a skill

requirement  of 𝑟𝑖𝑗 resources  for  one  or  more  skills 𝑗 ∈ 𝑆.  Creating
a  schedule  for  a  project  involves  giving  each  activity 𝑖 a  start  time
𝑠𝑖. In order to do this, resources that master the required skills need
to be assigned to the activity for the entire duration of this activity.
Each  resource 𝑘 ∈ 𝑅 can  perform  one  skill  per  activity 𝑖 and  is
thus disjunctive. The objective is to minimize the project makespan,
calculated by the finish time of the dummy end activity. An overview
of the variables used can be found in Table 2.

3.1.  Four problem formulations

In this paper, four different version of the MSRCPSP are considered,
a  detailed  description  of  which  can  be  found  in  [13].  Each  version
shares  the  same  project  objective,  but  is  different  in  how  it  consid-
ers skills, skill levels, flexibility in assigning resources, and how the
skill levels of resources have an impact on the duration of activities.
These formulations differentiate themselves from one another by using
various variables, which are outlined below. The classification of each
considered MSRCPSP version along with how skill levels are used in it,
is given in Table 3.

• Skill distribution: The basic version of the MSRCPSP assumes
that the workforce consists out of homogeneous resources. These
resources are able to master skills and no distinction is considered
between how well a resource can perform a skill. In this problem,
the skill distribution 𝑏𝑗 𝑘 is a representation of which skills 𝑗 a
resource 𝑘 masters (𝑏𝑗 𝑘 = 1) or not (𝑏𝑗 𝑘 = 0). The MSRCPSP with
categorical  skills  (cat) employs 𝑏𝑗 𝑘 in  order  to  decide  which
resources can be assigned to the skill requirements of an activity.
• Skill level distribution: To allow resources to master skills at a
specific level, the skill level set 𝐿 = {1, … , |𝐿|} and the discrete
skill level distribution 𝑏𝑙𝑗 𝑘 are included in the problem definition.
𝑏𝑙𝑗 𝑘 equals 𝑙 ∈ 𝐿 if  resource 𝑘 masters  skill 𝑗 at  level 𝑙 and
zero if resource 𝑘 does not master skill 𝑗. To take the skill levels
into account, the requirements of activities are expanded to the
skill level requirements 𝑟𝑖𝑗 𝑙. An activity 𝑖 requires 𝑟𝑖𝑗 𝑙 resources
to work on skill 𝑗 at level 𝑙. The specifics of when a resource is
able to be assigned to these requirements, are dependent on which
MSRCPSP formulation is considered. In this setting, two different
MSRCPSP variants are distinguished. In the MSRCPSP with Task
Level  Restriction  (TLR) a  resource  can  work  on  an  activity
when  its  mastered  skill  level  of  skill 𝑗 is  strictly  equal  to  the
required skill level 𝑙 of skill 𝑗. The TLR formulation thus enforces
a strict matching between the assigned resource’s skill level and

3

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table 2
Overview of the variables used in the four MSRCPSP formulations.
Type

Variable

Sets

Parameters

Decision variables

A
N
R
S
L
𝑏𝑗 𝑘
𝑏𝑘
𝑏𝑙𝑗 𝑘
𝑑𝑖
𝑑𝑗 𝑘
𝑑min
𝑝𝑖
𝑝𝑎
𝑖
𝑟𝑖𝑗
𝑟𝑖𝑗 𝑙
𝑠𝑖
𝑥𝑖𝑗 𝑘
𝑦𝑗 𝑘
𝑧𝑖𝑗

Description
Set of precedence arcs
Set of activities
Set of resources
Set of skills
Set of discrete skill levels
Skill distribution for the resource 𝑘 for the skill 𝑗
The breadth of resource 𝑘
The discrete skill level distribution ∈ 1, … , |𝐿|
Minimum average depth of the assigned resources on activity 𝑖
The depth of resource 𝑘 for skill 𝑗
Minimum possible depth
The standard duration of activity 𝑖
The adjusted duration of activity 𝑖
The requirements of activity 𝑖 for skill 𝑗
Requirements of activity 𝑖 for skill 𝑗 for level 𝑙
The start-time of activity 𝑖
1, if resource 𝑘 is assigned to skill 𝑗 of activity 𝑖, zero otherwise
1, if resource 𝑘 masters skill 𝑗, zero otherwise
1, if activity 𝑖 requires skill 𝑗, zero otherwise

Table 3
Classifications of four MSRCPSP formulations and their use of skill levels as proposed by Snauwaert and Vanhoucke [13].
Formulation
MSRCPSP with categorical skills
MSRCPSP with variable activity duration
MSRCPSP with task level restriction
MSRCPSP with resource level flexibility

Classification
(𝑚𝑠, 1, 𝑇 𝑅|𝑐 𝑝𝑚|𝐶𝑚𝑎𝑥)
(𝑚𝑠, 1, 𝐻 , 𝑇 𝑅, 𝐸 𝑓 𝑓 |𝑐 𝑝𝑚, 𝑐 𝑜𝑛𝑡|𝐶𝑚𝑎𝑥)
(𝑚𝑠, 1, 𝐻 , 𝑇 𝑅, 𝑇 𝑅|𝑐 𝑝𝑚|𝐶𝑚𝑎𝑥)
(𝑚𝑠, 1, 𝐻 , 𝑇 𝑅, 𝐹 𝑙 𝑒𝑥|𝑐 𝑝𝑚|𝐶𝑚𝑎𝑥)

cat
varDur
TLR
RLF

Abbreviation

Skill level use
None
Calculation of 𝑝𝑎
Assignment of resources
Assignment of resources

𝑖

the required skill level. In the MSRCPSP with Resource Level
Flexibility (RLF) the assignment of resources is more flexible.
In this formulation, a resource 𝑘 can be assigned to an activity
when its mastered skill level 𝑏𝑙𝑗 𝑘 of skill 𝑗 equals, or is higher
than the required skill level 𝑙 of skill 𝑗. In the RLF formulation a
flexible matching is imposed between the assigned resource’s skill
level and the required skill level. This allows for more versatile
assignments compared to the TLR formulation.

of  activities  by  assigning  appropriate  resources  that  meet  these  re-
quirements.  In  Section 4.3 an  example  project-instance  is  provided.
In Section 4.4 various characteristics are described that will be used
to calculate the project priority rule values. Finally, in Section 4.5 a
comparative  analysis  is  provided  to  compare  the  methodology  with
procedures from the literature.

4.1.  Parallel schedule generation scheme

• Depth: The depth 𝑑𝑗 𝑘 describes the efficiency level of resource
𝑘 for skill 𝑗. Depth is derived from the discrete skill level dis-
tribution 𝑏𝑙𝑗 𝑘 using  Eq. (1).  In  this  equation, 𝑑𝑚𝑖𝑛 is  used  as
the minimum possible depth if a resource 𝑘 masters a skill 𝑗 at
the lowest discrete skill level. In the MSRCPSP with variable
activity duration (varDur), the depth of assigned resources is
used to calculate the adjusted processing time 𝑝𝑎
𝑖 of activity 𝑖. In
this problem, no skill level requirements are considered, instead
𝑟𝑖𝑗 is used. The idea behind this variant is that resources with a
high depth will reduce the processing time of an activity, while
resources with a low depth will increase the processing time. 𝑝𝑎
𝑖
is dependent on the minimum average depth 𝑑𝑖 of the assigned
resources following Eq. (2). The 𝑑𝑖 of activity 𝑖 can be calculated
using Eq. (3).
𝑏𝑙𝑗 𝑘 − 1
𝑑𝑗 𝑘 =
|𝐿| − 1
𝑝𝑖
𝑝𝑎
𝑖 =
( ∑
𝑑𝑖
𝑑𝑖 = min
𝑗

𝑘∈𝑅 𝑑𝑗 𝑘 × 𝑥𝑖𝑗 𝑘
𝑟𝑖𝑗

(1)
(2)

+ 𝑑min

(3)

)

4.  Methodology

In this section, the different steps of the solution methodology are
discussed. In Section 4.1 the schedule generation scheme is presented.
The scheme uses three types of priority rules as input to assign multi-
skilled  resources  to  activities  and  to  determine  the  start  times  and
finishing  times  of  activities  from  a  project  instance.  Section 4.2 de-
scribes how an assignment procedure satisfies the skill requirements

4

A  parallel  scheduling  generation  scheme  (PSGS)  is  an  iterative
heuristic that selects at predefined timepoints the activities available
to be scheduled. It does this by assigning resources to them as long as
enough resources are available in order to determine the time required
to  complete  the  project.  The  used  PSGS  is  based  on  the  algorithm
of  Almeida  et  al.  [24],  although  the  resource  assignment  procedure
has been changed. In the PSGS at a specific timepoint, multi-skilled
resources can be classified into two different categories. A resource is
considered to be ‘‘Free’’ when they are not assigned to an activity at the
current timepoint, or ‘‘Assigned’’ if they are. Additionally, activities
are classified into different states at a specific timepoint in the schedule.
An  activity  is  considered  to  be ‘‘Eligible’’ if  all  of  its  predecessor-
activities are completed. An activity is ‘‘Possible’’ if it is eligible and
all its skill (level) requirements can be met by assigning free resources
that master the required skills. An activity is ‘‘Scheduled’’ if all of its
skill requirements are met and the current timepoint has not exceeded
the activity’s finishing time. An activity is ‘‘Completed’’ if resources
with the required skills worked on the activity for the entire duration
of that activity and the current timepoint is equal to, or has exceeded
the activities finishing time.

In this paper, an activity, resource, or skill (level) requirement is
referred to as an object. The structure and relationship between these
objects is  provided  in Fig.  1.  In  the  traditional  formulation  of  the
RCPSP, the activities show requirements for resources. The MSRCPSP
defines these activity requirements in terms of skills
or levels of
)
(𝑟𝑖𝑗 𝑙
, while multi-skilled resources master one or more of these
skills
skills (levels). Consequently there is no direct link between activities
and  resources  anymore.  For  this  reason,  the  three objects must  be

(𝑟𝑖𝑗

)

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 1. Structure and relations between objects.

used to define three types of priority rules consisting of the selection
of  an eligible activity,  selecting  a  skill  (level)  requirement  from  this
activity, and assigning the appropriate resource to this requirement.
The scheduling scheme uses the concept of priority rules to determine
the order in which the objects should be prioritized. These rules use
specific  project  characteristics  to  create  a  priority  list  in  which  the
objects are ordered from highest to lowest value. The characteristics are
based on intrinsic values of the objects to be prioritized. The PSGS takes
one of each priority rule type as input and calculates the makespan of
the project based on the chosen rule combinations. These three rule
types serve different roles within the algorithm, although they have an
impact on the efficiency of one another.

• Activity priority rules: This rule type determines the order in
which  activities  are  prioritized  for  scheduling.  When  there  are
multiple eligible activities at a certain timepoint, the algorithm
selects the activity with the highest priority for the next steps in
the procedure. It is well-known in literature that the choice of an
activity priority rule has an impact on the makespan of the project
as is shown in [3] and many more.

• Skill priority rules: Once the activity priority rule has selected
an eligible activity to add to the schedule, and this activity has
multiple skill requirements, the skill priority rule determines the
order in which these requirements are considered. In case an ac-
tivity 𝑖 has more than one requirement for the skill 𝑗 (𝑟𝑖𝑗 > 1
)
, the
requirements are prioritized in decreasing order of their required
level 𝑙.

• Resource priority rules: Once the skill priority rule has selected
a requirement of an eligible activity, it needs to be decided which
resource  will  be  assigned  to  this  particular  requirement.  A  re-
source  priority  rule  provides  the  order  in  which  resources  are
considered for assignment on this requirement.

The  workflow  and  logic  of  the  presented  PSGS  is  represented  in
Fig. 2. A first step in the algorithm is to calculate priority values for
all  activities,  resources,  and  skills  to  then  select  a  priority  rule  for
each of the objects. The selected rules provide the priority order for
the objects and act as an input for the generation scheme. The PSGS
starts  by  setting  the  state  of  the  dummy  start  activity  to completed.
Next,  the  algorithm  updates  the  set  of eligible activities  after  which
the eligible activity  with  the  highest  priority  is  selected.  The  PSGS
uses an assignment procedure, described in Section 4.2, to verify if all
requirements of the selected activity can be met, making the activity
possible. If the activity is considered to be possible, the PSGS uses the
skill priority rule and resource priority rule to assign resources to the
activity  for  the  entire  duration  of  this  activity,  making  the  activity
scheduled.

When  every eligible activity  at  the  current  timepoint  has  been
checked with the assignment procedure or the amount of free resources

5

equals zero, the PSGS proceeds to the next timepoint. This timepoint is
determined by adding the smallest duration among all the scheduled
activities  to  the  current  timepoint.  When  the  timepoint  equals  the
finishing time of one or more of the scheduled activities, these activities
are considered to be completed, and the assigned resources are set to
free. The PSGS then updates the set of eligible activities and continues
the procedure.

The scheme continues until all activities are completed and thus
the  makespan  is  obtained,  or  until  it  is  found  that  the  instance  is
infeasible for the priority rules used. This feasibility issue is explained
in Section 4.2.

4.2.  Assignment procedure

For a specific activity, the PSGS uses the skill- and resource pri-
ority rules in an assignment procedure to decide which resources are
assigned to which skill (level) requirements. Given an elgibile activity 𝑖,
the procedure selects the skill requirement of activity 𝑖 with the highest
priority, determined by the skill priority rule. Once the requirement is
selected, it is possible that multiple free resources master this required
skill at the required level. The procedure uses the resource priority rule
to select the resource with the highest rank which is able to meet these
requirements.

When the procedure considers free resources for assignment on the
requirement 𝑟𝑖𝑗 of activity 𝑖 on skill 𝑗, it is possible that no resource,
capable  of  meeting  this  requirement,  can  be  found.  The  absence  of
suitable resources can be attributed to one of two causes which each
has a solution strategy.

• Assigned  to  a  different  activity: The  skill  requirement 𝑟𝑖𝑗 of
activity 𝑖 on skill 𝑗 cannot be met at the current timepoint, since
all  resources  with  the  required  skill  are  assigned  to  different
scheduled activities. In this case, the required skills at the required
levels are not present in the set of free resources. The PSGS must
postpone  the  scheduling  of  activity 𝑖 until  the  necessary  skills
become available within the pool of free resources.

• Assigned to the same activity: It is also possible that the skills
required  by  activity 𝑖 are  available  within  the  pool  of free re-
sources, but the ranking of considered resources and skill require-
ments cause infeasibilities to occur. Since the resource priority
rule determines the order of the resources to be assigned to an
activity, and the assignment is done for a skill 𝑗 determined by
the  skill  priority  rule,  it  is  possible  that  such  rankings  lead  to
infeasible  solutions.  For  example,  if  activity 𝑖 requires  both  a
(
resource with skill 𝑗1 and 𝑗2
then the order of
𝑟𝑖𝑗1
assigning these skills determine whether a feasible solution can
be found.

)
= 1

= 𝑟𝑖𝑗2

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 2. Overview and workflow of the solution methodology.

Assume that two free resources are available for the assignment

(

)
= 1

on the skill requirements of activity 𝑖. Resource 𝑘1 masters only
while resource 𝑘2 masters two skills 𝑗1
one skill 𝑗1
)
. In case that the resource priority rule
= 1
and 𝑗2
𝑦𝑗1𝑘2
assigns 𝑘2 to activity 𝑖 for skill 𝑗1, then the lower ranked resource

𝑦𝑗1𝑘1
= 𝑦𝑗2𝑘2

(

𝑘1 is unable to be assigned to activity 𝑖 since it does not master
the  required  skill 𝑗2 which  leads  to  an  infeasible  solution.  In
that  case,  it would have been more advantageous  to prioritize
resource 𝑘1 initially (for skill 𝑗1) and then consider resource 𝑘2
for  skill 𝑗2.  Therefore,  when  such  infeasibility  occurs,  a  swap
between  the  resources  (𝑘1 and 𝑘2)  will  be  made  as  a  simple

6

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 3. Example project network and characteristics.

Fig. 4. The schedules for two different rule combinations for the example project instance.

repair of the infeasibility and the algorithm continues until all
skill requirements are satisfied for activity 𝑖 (or until no feasible
solution can be found).

4.3.  Example project

In this section an example instance is solved using the described
procedure for the cat formulation. The project consists out of 4 activi-
ties, including a dummy start and end activity, and 2 project activities.
Each activity has a processing time 𝑝𝑖 and requires 𝑟𝑖𝑗 resources that
master the skill 𝑗. In this project, 2 skills are considered which are able
to be mastered by 3 multi-skilled resources. Two resources (𝑘 = 1, 𝑘 = 3)
with identical skill sets are included in the workforce to demonstrate
the  impact  of  priority  rule  combinations  on  activity  postponements.
The inclusion of these two resources allows the parallel scheduling of
both project activities. Fig. 3 displays the project network, activity- and
resource characteristics. Additionally, the used priority rules and the
order of their respective objects are displayed.

Consider the LPT - LSC - HB rule combination. The 𝐿𝑃 𝑇 activity
rule first considers activity 𝑖 =  2 which requires one resource 𝑘 that
masters skill 𝑗 = 1. The 𝐻 𝐵 rule considers resource 𝑘 = 2 for assignment
on this skill requirement. As this resource masters the required skill,
an assignment is possible and activity 𝑖 =  2 becomes scheduled. At
this timepoint the workforce does not contain enough free resources
that master the required skills to schedule activity 𝑖 = 1. Thus activity
𝑖 = 1 is postponed until the required skills become available. Activity
𝑖 = 2 becomes completed at timepoint 3 which causes resource 𝑘 = 2
to become free. The 𝐿𝑃 𝑇 rule now considers activity 𝑖 = 1 which has
multiple skill requirements. The 𝐿𝑆 𝐶 skill priority rule first considers
the requirements for skill 𝑗 = 1. The 𝐻 𝐵 resource priority rule considers
resource 𝑘 = 2 for assignment on this requirement, and as this resource
masters the required skill, the assignment is performed. Next, the 𝐿𝑆 𝐶
rule considers the requirements for skill 𝑗 = 2. However, notice that no
free resources are present in the workforce which master this required
skill as resource 𝑘 =  2 is already assigned. In this case, postponing

activity 𝑖 = 1 will not have any effect on the assignment procedure. The
repair function is activated which swaps the assignment of resource 𝑘 =
2 from the requirement of skill 𝑗 = 1 to the requirement of skill 𝑗 = 2.
Resource 𝑘 = 1 is then assigned to the remaining requirement of skill
𝑗 = 1 which allows activity 𝑖 = 1 to be scheduled. The project can be
completed with a makespan equal to 8. Different resource assignments
and activity start times can be obtained by changing the used priority
rules. Consider the LPT - LSC - LB rule combination. In this case, no
repair function is required and the priority rules allow the activities to
be scheduled in parallel which results in a makespan of 5. The obtained
schedules for the different rule combinations are displayed in Fig. 4.

4.4.  Priority heuristics

In this section, different project characteristics derived from intrin-
sic  project  values  are  outlined.  Most  of  the  priority  rules  use  skills
and resource information, which are summarized in Sections 4.4.1 and
4.4.2. This information can be combined with parameters and binary
variables  described  in  Section 3 to  calculate  priority  values.  In  this
research, 45 activity, 34 resource, and 18 skill priority rules are consid-
ered. These rules include existing and newly developed priority rules.
All the considered priority rules are provided with their mathematical
equation or their reference in Appendix A. Tables A.1, A.2, and A.3
display all the considered activity-, skill-, and resource priority rules
respectively.

4.4.1.  Skill characteristics

Skill  Factor: The  skill  factor 𝑆 𝐹𝑖 is  a  measure  that  represents  the
number of skills requested by an activity 𝑖 [12]. The 𝑆 𝐹𝑖 is derived
from the resource factor which is introduced by Kolisch and Sprecher
[35]. It has a value between 0 and 1. The higher the 𝑆 𝐹𝑖, the more skills
and thus resources are required to complete activity 𝑖. The skill factor
can be calculated using Eq. (4).

(4)

∑

𝑗 𝑧𝑖𝑗
|𝑆|

𝑆 𝐹𝑖 =

7

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 5. Overview of experimental design.

Skill  Criticality: The  skill  criticality 𝑆 𝐶𝑗 of  a  skill 𝑗 is  a  measure
that  quantifies  how  crucial  a  skill  is  in  the  considered  project.  The
𝑆 𝐶𝑗 is derived from the criticality indicator, developed by Bellenguez-
Morineau and Néron [16]. The 𝑆 𝐶𝑗 takes skill requirements of skill
𝑗 into account alongside the presence of this skill in the workforce.
The  higher  this  criticality,  the  higher  the  chance  that  this  skill  will
cause resource conflicts. It can be calculated using Eq. (5). The 𝑆 𝐶𝑗
is introduced by Snauwaert and Vanhoucke [13].

𝑆 𝐶𝑗 =

∑
𝑖(𝑟𝑖𝑗 × 𝑝𝑖)
𝑘 𝑦𝑗 𝑘 × ∑
𝑖 𝑝𝑖

∑

Vanhoucke  [13]  defines  two  types  of  resource  criticality.  The  basic
resource criticality 𝑅𝐶 𝑏
𝑘 incorporates the breadth and depth for each
resource 𝑘. It can be calculated with Eq. (8). 𝑅𝐶 𝑏
𝑘 is not affected by the
requirements of activities and only depends on workforce characteris-
tics. The advanced resource criticality 𝑅𝐶 𝑎
𝑘 integrates breadth, depth
and the project-specific ranked skill criticality 𝑅𝑆 𝐶𝑗 for the mastered
skills of resource 𝑘. 𝑅𝐶 𝑎
∑
𝑅𝐶 𝑏

𝑘 is calculated using Eq. (9).

(8)

((1 − 𝑑𝑗 𝑘) × 𝑦𝑗 𝑘)

𝑘 = 𝑏𝑘 +

𝑗

𝑅𝐶 𝑎

𝑘 =

(5)

∑

𝑗

((𝑅𝑆 𝐶𝑗 − 𝑑𝑗 𝑘 + 1) × 𝑦𝑗 𝑘)

(9)

Ranked Skill Criticality: The ranked skill criticality 𝑅𝑆 𝐶𝑗 of a skill 𝑗
uses 𝑆 𝐶𝑗 to give this skill a rank relative to the other skills. The 𝑅𝑆 𝐶𝑗
of the skill with the highest 𝑆 𝐶𝑗 is equal to |𝑆|, while the 𝑅𝑆 𝐶𝑗 of the
least critical skill equals 1. The 𝑅𝑆 𝐶𝑗 is introduced by Snauwaert and
Vanhoucke [13].

Skill Strength: The skill strength 𝑆 𝑆𝑗 of a skill 𝑗 is the rate at which
skill 𝑗 appears in the workforce and the amount of skill 𝑗 is required by
the activities in the project. The skill strength developed by Snauwaert
and Vanhoucke [13] is equivalent to the resource strength, first de-
scribed by Kolisch et al. [36]. To calculate the skill strength 𝑆 𝑆𝑗 of skill
𝑗, Eq. (6) is used with the skill availability 𝑎𝑗 = ∑
𝑘 𝑏𝑗 𝑘, the minimum
skill availability 𝑎𝑚𝑖𝑛
=  max𝑖(𝑟𝑖𝑗 ), and the maximum skill availability
𝑎𝑚𝑎𝑥
𝑖 𝑟𝑖𝑗 .
𝑗
𝑎𝑗 − 𝑎𝑚𝑖𝑛
𝑗
𝑗 − 𝑎𝑚𝑖𝑛
𝑎𝑚𝑎𝑥

𝑆 𝑆𝑗 =

= ∑

(6)

𝑗

𝑗

4.4.2.  Resource characteristics

Number of Resources: The number of resources 𝑛𝑟𝑅𝑖 of activity 𝑖 is
the total amount of resources capable of fulfilling at least one of the
requirements for activity 𝑖. The determination of this value relies on
which MSRCPSP formulation is considered. In case of the TLR and RLF
formulations, skill levels need to be taken into account.

Breadth Compatibility: The breadth compatibility 𝐵 𝐶𝑘 of a resource
𝑘 measures how easily this resource can be replaced within the work-
force. For every skill 𝑗 that is not mastered by resource 𝑘, it is counted
how many other resources master this skill 𝑗. This value is then summed
over all skills to obtain the breadth compatibility 𝐵 𝐶𝑘 for resource 𝑘.
Resource Weight: The resource weight 𝑅𝑊𝑘 of resource 𝑘 takes the
number of skills a resource masters into account along with the scarce-
ness and the demand for these skills. 𝑅 is the total set of resources
while 𝑁𝑗 represents the set of activities that require skill 𝑗. The resource
weight is introduced by Almeida et al. [24] and can be calculated with
Eq. (7).

𝑅𝑊𝑘 = 𝑏𝑘 × max
𝑗∈𝑏𝑘

⎧
⎪
⎨
⎪
⎩

∑

|𝑅|
𝑦𝑗 𝑘

𝑘

×

∑

𝑖∈𝑁𝑗

(𝑝𝑖 × 𝑟𝑖𝑗 )

⎫
⎪
⎬
⎪
⎭

(7)

Resource Criticality: The resource criticality is a measure which de-
termines the weight of each resource 𝑘 in the project. Snauwaert and

8

4.5.  Comparative analysis

This section presents a comparative analysis of the differences and
similarities between the proposed procedure and two established meta-
heuristic procedures from the literature.

The first meta-heuristic (MH1), developed by Snauwaert and Van-
houcke  [27],  is  specifically  constructed  to  solve  MSRCPSP  instances
for  the  varDur  formulations.  It  is  a  GA  based  approach  which  uses
an activity list, priority rule list and resource list representation. This
algorithm uses the activity list in a PSGS in order to schedule activ-
ities, after which the priority list is used to select a resource priority
rule for each individual activity. The population based approach uses
a  2-tournament  selection  procedure  to  select  parent  solutions.  Child
solutions are created by using two crossovers (CO). The low demand
range CO modifies the activity list and is a two-point CO that creates
new solutions based on the total resource requirement of an activity.
Additionally, a random two-point CO is included. In this algorithm,
several local search techniques (LS) are adapted. Child solutions have a
chance to be mutated using a swap-mutator which swaps two random
values in one of the lists. The modify-mutator changes one random
value in the priority rule list. The algorithm uses a forward–backward
scheduling LS which is based on the well known iterative scheduling
algorithm proposed by Li and Willis [37]. Based on project character-
istics, a different assignment LS is selected by the algorithm. This is
either a resource based or activity based LS. MH1 has been expanded
by Snauwaert and Vanhoucke [38] to a general solution framework
(MH2) which is adaptable to multi-skilled scheduling problems with
hierarchical skill levels. This framework uses a problem-specific LS that
varies  based  on  the  considered  formulation.  From  this  comparative
analysis, it becomes clear that the presented heuristic procedure is less
complex and thus simpler to implement in practice. In Table 4, the
differences and similarities between the presented procedure and the
two meta-heuristic procedures are represented.

5.  Computational experiments

Computational  experiments  have been conducted  to evaluate  the
solution quality of the priority rules discussed in Section 4. The goal
of  the  experimental  design  is  to  create  a  heuristic  procedure  that
uses  the  best  performing  priority  rule  combinations  to  solve  project
instances for the four discussed MSRCPSP formulations. The solution
approaches  have  been  coded  in  C++  and  are  tested  with  an  Apple
M1  processor.  In  Section 5.1,  the  artificial  data  instances  that  are

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table 4
Comparative analysis between solution procedures.

MH1

MH2

Type
Formulations

Schedule scheme
Activity list
Resource list
Skill list
priority rule list
Parent selection
Cross over

Scheduling LS
Assignment LS

Problem specific LS
Mutators

#schedules

Meta-heuristic
–
varDur
–
–
PSGS
Yes
Yes
No
Yes
2-tournament selection
Low demand range CO
Random two-point CO
Forward - backward
Resource based
Activity based
No
Swap mutator
Modify-mutator
15.000

Meta-heuristic
cat
varDur
TLR
RLF
PSGS
Yes
Yes
No
Yes
2-tournament selection
Low demand range CO
Random two-point CO
Forward - backward
Resource based
Activity based
Yes
Swap mutator
Modify-mutator
15.000

Presented procedure
Heuristic
cat
varDur
TLR
RLF
PSGS
Yes
Yes
Yes
No
No
No

No
Repair function

No
No
No
40

used in the experimental design and which are obtained from [13],
are  introduced.  In  Section 5.2,  the  skill  and  resource  priority  rule
combinations are evaluated and selected based on two metrics using a
Pareto front approach. These rule combinations are then combined with
all considered activity priority rules in Section 5.3 and 40 compatible
rule combinations are chosen based on their cumulative performance.
Finally,  in  Section 5.4,  these  rule  combinations  are  used  to  solve  a
benchmark  dataset  and  the  results  are  compared  with  current  best
known solutions. The experimental design and rule selection process
are displayed in Fig. 5 as an overview.

5.1.  Data selection

The MSLIB dataset, developed by Snauwaert and Vanhoucke [13],
contains four subsets with each their own research purposes. A training
set will be assembled by selecting 135 instances from each subset, in a
controlled way to maximize diversity in skill indicators, leading to 540
instances in total. This training set will be used in Experiments 1 and 2,
while all 32,480 artificial instances of MSLIB will finally be solved in
Experiment 3. To select 135 instances for each of MSLIB1 through 3, the
instances are categorized into equal intervals based on three indicators
of instance complexity proposed by Snauwaert and Vanhoucke [13].
The  instances  are  classified  in  the  following  intervals: [0.00 − 0.33],
]0.33 − 0.66],  and ]0.66 − 1.00].  Five  instances  are  randomly  selected
from each interval, leading to 33 × 5 = 135 instances for each subset.
These indicator values are as follows:

1: Serial-parallel-indicator (𝑆 𝑃 ): The 𝑆 𝑃 measure [39], represents
how serial or parallel a project network is. The measure can have a
value  between 0 and 1.  An 𝑆 𝑃 =  0 indicates  a  completely  parallel
network, while a 𝑆 𝑃 = 1 represent a completely serial network.

2: Project skill factor (𝑆 𝐹 ): The project skill factor 𝑆 𝐹 , introduced
by Snauwaert and Vanhoucke [13] and based on the activity specific
skill factor 𝑆 𝐹𝑖
introduced by Correia et al. [12] specifies the ratio
of the average number of skills required in each activity. This param-
eter defines the density of the skill requirements matrix and can be
calculated using Eq. (10).

∑

𝑆 𝐹 =

𝑖 𝑆 𝐹𝑖
𝑛

(10)

3: Project skill strength (𝑆 𝑆): The project skill strength 𝑆 𝑆 measures
the total skill scarceness in the project by comparing the total number
of skills available in the project to the number of skills required in the
project. It is introduced by Snauwaert and Vanhoucke [13] and can be

9

∑

calculated using Eq. (11).
𝑗 𝑎𝑗 − ∑
𝑗 − ∑
𝑗 𝑎𝑚𝑎𝑥

𝑗 𝑎𝑚𝑖𝑛
𝑗
𝑗 𝑎𝑚𝑖𝑛
𝑗

𝑆 𝑆 =

∑

(11)

The  MSLIB4  subset  is  less  diverse  in  the  values  for  these  three
complexity indicators, but consists of 5000 instances that are hard to
solve  according  to  Snauwaert  and  Vanhoucke  [13].  Due  to  the  lack
of structure for the indicators, 135 instances are randomly chosen and
added to the training set, resulting in 4 × 135 = 540 instances in total.

5.2.  Experiment 1: Pareto approach

Since this study proposes 45 activity rules, 18 skill rules and 35 re-
source rules, there are 28,350 possible combinations in which they can
be implemented and tested. This first experiment aims at reducing this
high number of possible combinations to a reasonable number by se-
lecting the most promising combinations using two criteria displayed as
a Pareto front. This approach is often used in multi-objective optimiza-
tion in order to identify a set of optimal solutions that offer a trade-off
among competing objectives. These competing objectives are the per-
centage  feasibility  (%𝐹 )  and  the  percentage  gap  (%𝐺 𝐴𝑃 ).  The %𝐹
measures how many times a combination results in a feasible solution
(high values are better), while the %𝐺 𝐴𝑃 shows the relative difference
between  the  makespan  of  the  best  known  solution  of  each  instance
and the makespan obtained by the used rule combination as shown
in Eq. (12). In this equation, 𝑍𝐻 represents the makespan obtained by
the priority rule heuristic, and 𝑍𝐵 𝐾 𝑆 the makespan of the current best
known solution. The current BKS were obtained by running a genetic
algorithm which are described in Section 4.5. For each project instance,
the running time of this algorithm has an average of 51.03 s for the cat
formulation [13], 64.33 s for the varDur formulation [27], 81.63, and
87.92 s for the TLR and RLF formulation respectively [38]. The current
BKS can be downloaded from: https://www.projectmanagement.ugent.
be/research/project_scheduling/MSRCPSP.

%𝐺 𝐴𝑃 =

𝑍𝐻 − 𝑍𝐵 𝐾 𝑆
𝑍𝐵 𝐾 𝑆

× 100%

(12)

Since  an  activity  rule  has  no  impact  on  the  feasibility  of  an  in-
stance, this experiment considers the LST rule to schedule the activi-
ties. Almeida et al. [24] have reported that this LST rule performs best,
on average. This choice reduces the number of unique combinations to
1 × 18 × 35 = 630. Moreover, the repair function to increase %𝐹 is not
applied in this experiment, and will only be evaluated later.

The  results  are  displayed  in Fig.  6 for  the  four  variants  of  the
MSRCPSP, with the %𝐺 𝐴𝑃 on the 𝑋-axis and 1 − %𝐹 on the 𝑌 -axis. It

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 6. Pareto solution space of all skill and resource priority rule combinations, integrated with the LST activity priority rule.

Fig. 7. Trade-off between the %𝐹 and %𝐺 𝐴𝑃 for the first Pareto Front rule combina-
tions of the cat formulation.

can be observed that the Pareto sets differ across the four formulations,
which implies that the effectiveness of a rule combination in obtaining
a  Pareto  optimal  solution  is  dependent  on  the  used  formulation.  In
Fig. 7 the trade-off between the %𝐹 and %𝐺 𝐴𝑃 is shown for the rule
combinations that lie on the first Pareto Front of the cat formulation.
These results can be generalized for the other formulations and validate
the use of the Pareto Front approach as a rule selection procedure.

Furthermore, Fig.  8 illustrates  that  selecting  consecutive  Pareto
Fronts until at least 10 rule combinations are chosen is sufficient to
surpass  the  kneepoint  of  the  declining  graph.  This  graph  represents
the rule combinations on the Pareto Front from the cat formulation,
showing  the  average  cumulative  performance  of  randomly  ordered
combinations with their performance iteratively assessed. Alongside the
average performance, the range between the minimum and maximum
values is plotted as the gray area.

If the first front does not contain a minimum of 10 rule combina-
tions, which is the case for the varDur formulation, consecutive fronts
are added until the minimum is reached. This process is show for the
varDur formulation in Fig. 9. The individual rule combinations which
are selecting using this method are listed in Table 5 (displayed as ‘skill
rule - resource rule’).

Fig. 8. The average cumulative performance of the 20 rule combinations of the first
Pareto Front of the cat formulation.

5.3.  Experiment 2: Selection compatible rule combinations

The goal of this experiment is to identify the rule combinations for
each MSRCPSP formulation with the best cumulative performance. To
do this, the skill and resource priority rule combinations from Table 5
are combined with all 45 considered activity priority rules. This results
in 900, 765, 540, and 585 rule combinations for the cat, varDur, TLR and
RLF variants respectively. To increase the overall solution quality, the
repair function and tie-breaker rules are included. Almeida et al. [24]
concluded that the LST activity priority rule and the LRW resource
priority rule generate, on average, solutions of good quality which is
why these rules are selected as tie-breakers for their respective objects.
Furthermore, the LSC skill priority rule is used as a tie-breaker for the
skill requirements as this rule reduces resource assignment conflicts.

In order to select well performing rule combinations, each combina-
tion is ranked according to its average performance on the training set
(from best to worst). The full line in Fig. 10 displays the cumulative
average makespan of these ranked single rule combinations. The first
ranked rule performs the best on average, and each time the next rule
is added, the quality of the solution is improved. This is done until
the entire set of 900, 765, 540, and 585 rule combinations are used to
solve the training set instances for the four formulations. The figure
clearly shows that using multiple rules always results in improvements.
The lowest point on the graph is very different from the starting point,

10

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 9. Pareto-front approach to select a minimum of 10 rule combinations for the varDur MSRCPSP variant.

Table 5
Selected skill and resource rule combinations for the four MSRCPSP variants.

Front 1

Front 1

Front 2

varDur
LSC - LARC
LSS - HAD
LSS - LBRC
LSS - LARC
LSS - RPOP
LSA - HAD
LAL - HAD
LAL - LBRC
HSC - HAD
LSA - LGB
LSA - LBRC
LSA - RPOP
HSA𝑚𝑖𝑛 - LGB
HSA𝑚𝑖𝑛 - LARC
LRL - LARC
HLR - LBRC
LAR - HAD

cat
HSC - HBCAD
HSC - LGD
LSA - HBCAD
LSA𝑚𝑖𝑛 - LGB
LSA𝑚𝑖𝑛 - LRSC
HSA𝑚𝑖𝑛 - LGB
LSA𝑚𝑎𝑥 - LGB
LSA𝑚𝑎𝑥 - LRSC
LAL - HAD
LAL - LBRC
LAL - HBCAD
LAL - LSC
LAL - LGD
HLR - LARC
HLR - RPOP
HLR - HBCAD
HLR - LSC
HLR - LGD
LAR - HWFB
HAR - LGB

Front 1

Front 2

Front 3

TLR
HSS - LSC
LSA - LRW
LSA - LSC
HSS - LRSC
LSA - LB
LSA - LRSC
LSA - LBPERC
LSA𝑚𝑖𝑛 - LSC
HSS - LGB
LSA - LGB
LSA - LAWFD
HSA𝑚𝑖𝑛 - LSC

Front 1

Front 2

Front 3

RLF
LSC - LGD
HSS - LGD
HSA - LGD
LRL - LRD
LSC - LRD
HSS - LRD
LAL - LTD
LLR - LRD
LSS - LRD
LSA - LRD
HSA𝑚𝑖𝑛 - LRD
HSA𝑚𝑖𝑛 - LGD
HAL - LGD

which means that a large amount of rule combinations have to be used
to schedule each project.

Given that significant improvements are possible, the rule selection
was expanded to sets of rule combinations which include a specific
amount of unique rule combinations. For example, pairs contain two
rule combinations that are created by combining each single rule com-
bination with every possible other single rule combination. These pairs
are then evaluated on the training set, and similar to the single rule
combinations,  are  then  ranked  in  descending  order  of  their  average
performance. The average best pair is then combined with all single
rule combinations to obtain triples that contain 3 rule combinations.
This  is  done  for  sets  containing 2, 3, 4, 5, 10, 15, 20,  and 40 rule
combinations. The starting point now consists of using the number of
rule combinations in the set and therefore performs significantly better
than the best single rule combination. The 40 selected rule combinations
are represented in Appendix B (Table B.1), where they are ranked in
the order they are added to the rule combination sets.

It can now be investigated how the sets of rule combinations per-
form  compared  to  each  other  to  finally  select  a  reasonable  number
of rule combinations with good results. For example, if a pair (2 rule

combinations) performs as well as the cumulative performance of the
10 best single rule combinations, the pair is preferred. The amount of
rule  combinations  the  various  sets  can  outperform  is  represented  in
Table 6. In this table, # represents the number of rule combinations in
the considered set. For example, in the cat formulation, the average best
triple (# = 3), performs just as well as the first 90 ranked singles (# = 1)
and just as well as the first 20 ranked pairs (# = 2). This performance is
represented graphically in Fig. 10.

In the next section, the sets of 40 rule combinations, as represented
in Table B.1, will be used to solve all 32,480 MSLIB instances for the
four formulations.

5.4.  Experiment 3: Performance of selected rules

In this experiment, the priority rule combinations which were se-
lected in Experiment 2 are employed to solve all 32,480 project in-
stances of the MSLIB dataset for each of the considered problem formu-
lations. This means that for each instance, maximum 40 schedules will
be generated leading to a total of 1,299,200 schedules per formulation.

11

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table 6
The amount of rule combinations the average best sets can outperform.
4

10

15

20

1

5

2

3

#

cat

TLR

2
3
4
5
10
15
20
40

2
3
4
5
10
15
20
40

27
90
104
158
413
432
539
673

9
31
58
82
228
244
292
398

–
20
21
32
167
250
362
732

–
12
14
15
83
150
207
362

–
–
3
14
93
267
298
687

–
–
5
12
86
154
257
436

–
–
–
10
46
133
257
615

–
–
–
3
37
70
117
400

–
–
–
–
46
189
258
701

–
–
–
–
24
57
75
348

–
–
–
–
–
45
105
340

–
–
–
–
–
59
81
375

–
–
–
–
–
–
37
361

–
–
–
–
–
–
25
204

–
–
–
–
–
–
–
178

–
–
–
–
–
–
–
113

varDur

RLF

#

2
3
4
5
10
15
20
40

2
3
4
5
10
15
20
40

1

3
6
11
15
57
123
169
333

13
30
41
87
191
271
285
521

2

–
2
6
9
25
52
102
258

–
2
7
27
67
143
173
477

3

–
–
2
7
35
66
103
264

–
–
8
25
38
101
159
472

4

–
–
–
3
23
43
93
319

–
–
–
13
38
86
147
425

5

–
–
–
–
16
43
85
307

–
–
–
–
25
92
159
440

10

–
–
–
–
–
9
42
163

–
–
–
–
–
15
40
349

15

–
–
–
–
–
–
14
143

–
–
–
–
–
–
29
261

20

–
–
–
–
–
–
–
87

–
–
–
–
–
–
–
172

Fig. 10. Cumulative average makespan of the single, double and triple rule combinations for the cat formulation.

Fig. 11 illustrates the cumulative performance in terms of average
makespan per added rule combination, progressing from the best single,
best pair,  and  so  forth,  until  the  set  of  all 40 rule  combinations  is
considered.  From  this  figure,  it  becomes  clear  that  each  added  rule
combination gives a significant improvement to the average makespan.
A detailed description of this cumulative performance of the rule
combinations is represented in Table 7. This table displays the CPU
times required to execute the heuristic across the considered formu-
lations  for  each  MSLIB  subset  using  the 40 rule  combinations.  The
%𝐼 column represents the total percentage of instances for which the
heuristic obtains better, equal, worse, or infeasible results compared to
the current BKS. It can be noticed that the cumulative performance of
the 40 selected rule combinations is able to find the current BKS for a
relatively large number of instances. However, the effectiveness of the
heuristic differs across the considered MSRCPSP variants and across the
different subsets. Additionally, new best known solutions are obtained,
especially for the RLF formulation.

Additionally,  for  these  instances,  the  obtained  average %𝐺 𝐴𝑃 of
the heuristic is provided. For example for the RLF variant, a new best
known solution is obtained for 11.19% of the instances with −4.25% as
average %𝐺 𝐴𝑃 . For 71.54% of the instances, the heuristic obtains an
equal solution as the current BKS. For 17.26% of the instances a worse
solution is obtained with an average %𝐺 𝐴𝑃 of 4.20%. Furthermore,
0.01% of the instances are infeasible using the 40 selected rule combi-
nations for the RLF variant. The average obtained makespan of the 40
selected rule combinations is displayed and compared with the average
makespan of the single best rule combination. These results confirm
that using a simple heuristic to solve MSRCPSP instances provides, on
average,  promising  results,  especially  because  the  heuristic  can  find

these equal (and better) solutions much faster. The presented priority
rule heuristic generates 40 schedules per instance which requires an
average of only 0.15 s.

This experiment demonstrates the effectiveness of the selected pri-
ority  rule  combinations  in  solving  a  substantial  number  of  project
instances from the MSLIB dataset. Researchers can use the generated
makespans  and  the  corresponding  number  of  rule  combinations  to
evaluate their own solution approaches. Furthermore, the newly ob-
tained BKS will be made publicly available on: https://www.projectm
anagement.ugent.be/research/project_scheduling/MSRCPSP. While the
presented  procedure  is  efficient  in  obtaining  good  solutions  on  the
MSLIB dataset which contains artificial project instances, it is important
to assess its applicability on empirical data. The following section will
implement the heuristic procedure on a case study to assess its practical
applicability.

6.  Discussion and advice

In this section, a discussion of the results and the best performing
rule combinations is handled. Additionally, a practical application is
given on how the procedure from Section 4 can be implemented in real-
world projects. In Section 6.1, the best performing rule combinations
per formulation are discussed. In Section 6.2 the practical potential of
the considered problems is discussed by using empirical data instances.
In  Section 6.3 a  decision  tree  is  constructed  which  selects  the  best
performing priority rule combinations for given project indicators.

12

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 11. Improvement of the cumulative average makespan per added rule combination.

Table 7
Performance of the 40 selected rule combinations on the MSLIB dataset.
%I

CPU(s)

Set

%GAP

Better

Equal

Worse

Infeasible

Total

Better

Worse

cat

varDur

TLR

RLF

MSLIB
MSLIB1
MSLIB2
MSLIB3
MSLIB4

MSLIB
MSLIB1
MSLIB2
MSLIB3
MSLIB4

MSLIB
MSLIB1
MSLIB2
MSLIB3
MSLIB4

MSLIB
MSLIB1
MSLIB2
MSLIB3
MSLIB4

4411.02
392.76
2232.16
878.08
908.01

4716.9
430.68
2357.78
947.61
980.83

4964.03
480.07
2395.4
1010.16
1078.41

4736.33
454.45
2335.18
952.61
994.09

0.11
0.06
0.22
0.08
0.1

8.08
7.76
11.04
7.95
3.48

0.13
0.11
0.1
0.09
0.28

11.19
6.83
7.81
9.89
26.12

72.75
81.91
89.99
75.61
22.88

0.10
0.10
0.04
0.15
0.06

70.50
74.86
79.68
73.80
40.40

71.54
78.36
82.57
72.50
40.38

27.14
18.03
9.79
24.31
77.02

91.82
92.14
88.92
91.9
96.46

26.97
22.48
18.56
24.25
54.48

17.26
14.79
9.62
17.59
33.48

0.00
0.00
0.00
0.00
0.00

0.00
0.00
0.00
0.00
0.00

2.40
2.55
1.66
1.86
4.84

0.01
0.02
0.00
0.02
0.02

3.85
1.93
0.48
2.94
14.63

11.81
12.67
11.33
11.94
11.22

1.75
1.59
1.12
1.43
3.93

0.25
0.39
0.01
0.34
0.29

−2.07
−2.22
−1.81
−2.42
−2.45

−0.24
−0.26
−0.18
−0.22
−0.71

−2.59
−1.85
−1.65
−2.70
−3.47

−4.25
−4.12
−4.30
−4.24
−4.28

14.20
10.70
4.97
12.07
19.00

12.88
13.78
12.76
13.01
11.66

6.36
6.89
5.97
5.81
6.89

4.20
4.57
3.52
4.30
4.21

Average Makespan
40 rules
1 rule
113.14
114.04
91.67
92.03
172.61
173.05
95.15
95.78
77.56
80.03

101.42
81.59
137.99
87.72
93.90

119.61
95.20
177.79
100.00
91.88

116.78
93.76
174.96
98.08
86.63

98.50
79.81
135.44
85.77
89.79

118.32
94.66
176.77
99.33
89.41

115.45
93.17
174.08
97.13
83.55

BKS

109.99
89.86
172.34
92.51
65.63

89.42
71.48
122.43
77.35
82.36

117.30
93.68
175.67
98.37
87.03

115.41
92.92
174.11
96.9
83.43

6.1.  Rule analysis

Generally, when considering all individual priority rules from the
combinations listed in Table B.1, there are 38, 14, and 16 unique activity,
skill and resource priority rules. Although the selected rule combinations
have a high variability, various patterns emerge. The most frequently
occurring activity priority rules occurring in the list of best-performing
rules of Table B.1 are 𝑀 𝑇 𝑆 𝑃 𝑇 and 𝐻 𝑇 𝑆 𝑅𝑆 𝐶 (both occurring 9 times)
closely followed by the 𝐺 𝐶 𝑅𝑊 𝐶 rule (8 times). Not surprisingly, these
three activity rules all incorporate information about (the number of)

successor activities in the network. This indicates that project activ-
ities  with  a  high  number  of  successors  should  get  a  higher  priority
when  constructing  a  schedule,  since  such  approach  leaves  room  for
other activities with more degrees of freedom (i.e. less successors) to
be scheduled later, which avoids resource conflicts. Of course, more
important  than  only  network  information  is  the  resource  and  skill
information, which is discussed next.

One fourth of all the selected skill priority rules is the 𝐿𝑆 𝐴 rule which
prioritizes the lowest available skills. Assigning resources to 𝑡ℎ𝑒𝑠𝑒 skills
first prevents conflicts that could otherwise postpone activities. For the
TLR variant, it is noticeable that all skill-rules present in Table B.1,

13

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Fig. 12. Overview of the revised skills and their hierarchical skill structure.

Fig. 13. Decision tree with project indicators and skill (level) information as input values and priority rule combinations in the leaf nodes.

use information about the availability of skills in one way or another.
The 𝐿𝑆 𝐴 rule prioritizes assigning resources to skill requirements with
low  availability,  ensuring  these  essential  skills  are  covered  first.  By
assigning resources that master multiple skills to the requirement of
the least available skill, the rule prevents resource conflicts that could
delay activities. This logic is also reflected in the fact that the 𝐿𝑆 𝐴
rule often pairs well with rules that favor low breadth resources, such
as the 𝐿𝐺 𝐵, 𝐿𝑅𝑆 𝐶, and 𝐿𝐵 rules. The top 4 performing rules in the
RLF variant also implement skill-availability, however, rules that focus
on levels, such as the 𝐿𝐴𝐿 and 𝐻 𝐴𝐿 rules become more present. The
emergence of skill level rules in the RLF variant, as compared to the
TLR variant, is due to the increased flexibility in resource assignments
in  this  formulation.  Allowing  resources  with  skill  levels  equal  to  or
above the required level to be assigned to the activity, which is the case
in the RLF variant, suggests that incorporating skill level information
into the priority rules is beneficial. Considering skill levels in the TLR
variant is irrelevant since resources with levels that are not equal to
the required level cannot be assigned to activities, which explains the
lack of level based skill rules in this variant.

For the varDur formulation it is clear that  rules with high depth
characteristics, perform well. The advantages of using these rules in
the varDur formulation are double. Prioritizing these resources would
decrease the durations of activities which results in a lower makespan
and causes high leveled resources to be occupied less long. The 𝐻 𝐴𝐷
rule is the most frequent appearing in the varDur formulation which
corresponds to the conclusions of Snauwaert and Vanhoucke [27]. In

the  RLF  formulation,  the  rule  combinations  which  are  used  for  the
resource  assignment  seem  to  be  more  consistent  compared  to  other
formulations. The best performing resource priority rules in the this for-
mulation focus on prioritizing resources with low depth characteristics,
such as the 𝐿𝐺 𝐷, 𝐿𝑇 𝐷, and 𝐿𝑅𝐷 rules. This approach is intuitively
clear,  since  giving  priority  to  these  resources  means  that  the  most
flexible resources are used later in the scheduling process, where they
can be scheduled easier within the remaining resource availabilities of
the partial schedule.

6.2.  Practical application

To  demonstrate  the  practical  relevance  of  well  performing  rule
combinations, empirical data instances are required that can be solved
for the considered problem formulations. The MSLIB data set includes
a subset called MSLIB5, which contains 19 empirical data instances.
These instances were collected from various sources, including a soft-
ware company and companies operating in the railway construction
industry.  These  industries  often  rely  on  a  combination  of  technical
and interpersonal skills from their workforce. Dainty et al. [40] uses
competency-based  evaluations  which identified planning,  leadership,
and  decision-making  as  essential  skills  for  managing  projects  effec-
tively. Additionally, van Heerden et al. [41] emphasizes the importance
of soft skills like adaptability, ethical behavior, and leadership. These
skills are crucial for addressing challenges, increasing productivity, and
enhancing team performance.

14

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table 8
Results of the decision tree on the (adapted) MSLIB5 instances.
File name
SF𝛼
CNC

|N|

OS

|S|

SP

SF

SS

SS𝛼

|R|

RA

RA𝛼

MSLIB_Set5_4.msrcp

19

1.41

0.74

0.61

MSLIB_Set5_5.msrcp

20

1.39

0.71

0.63

MSLIB_Set5_6.msrcp

13

1.36

0.82

0.58

MSLIB_Set5_7.msrcp

36

1.65

0.30

0.26

MSLIB_Set5_20.msrcp

55

1.32

0.77

0.54

MSLIB_Set5_21.msrcp

63

1.44

0.43

0.39

MSLIB_Set5_22.msrcp

95

1.32

0.36

0.34

MSLIB_Set5_23.msrcp

55

1.32

0.77

0.54

MSLIB_Set5_24.msrcp

55

1.32

0.77

0.54

MSLIB_Set5_25.msrcp

55

1.32

0.77

0.54

MSLIB_Set5_26.msrcp

55

1.32

0.77

0.54

MSLIB_Set5_27.msrcp

63

1.44

0.43

0.39

MSLIB_Set5_28.msrcp

63

1.44

0.43

0.39

MSLIB_Set5_29.msrcp

63

1.44

0.43

0.39

MSLIB_Set5_30.msrcp

63

1.44

0.43

0.39

MSLIB_Set5_31.msrcp

95

1.32

0.36

0.34

MSLIB_Set5_32.msrcp

95

1.32

0.36

0.34

MSLIB_Set5_33.msrcp

95

1.32

0.36

0.34

MSLIB_Set5_34.msrcp

95

1.32

0.36

0.34

MSLIB_Set5_35.msrcp

209

1.36

0.16

0.15

MSLIB_Set5_36.msrcp

209

1.36

0.16

0.15

MSLIB_Set5_37.msrcp

209

1.36

0.16

0.15

MSLIB_Set5_38.msrcp

209

1.36

0.16

0.15

MSLIB_Set5_39.msrcp

209

1.36

0.16

0.15

5

5

5

8

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

6

0.34

0.49

0.59

0.62

25

0.32

0.18

0.33

0.53

0.50

0.62

25

0.62

0.18

0.31

0.77

0.97

0.62

25

0.62

0.18

0.35

0.55

0.19

0.17

73

1.00

0.00

0.21

0.85

0.36

0.53

48

1.00

0.00

0.20

0.87

0.38

0.40

48

1.00

0.00

0.21

0.81

0.20

0.62

48

1.00

0.00

0.21

0.85

0.34

0.54

30

0.65

0.00

0.21

0.85

0.34

0.54

35

0.76

0.00

0.21

0.85

0.34

0.54

40

0.87

0.00

0.21

0.85

0.36

0.53

45

0.94

0.00

0.20

0.87

0.36

0.40

30

0.65

0.00

0.20

0.87

0.36

0.40

35

0.76

0.00

0.20

0.87

0.36

0.40

40

0.87

0.00

0.20

0.87

0.38

0.40

45

0.94

0.00

0.21

0.81

0.18

0.62

30

0.65

0.00

0.21

0.81

0.18

0.62

35

0.76

0.00

0.21

0.81

0.18

0.62

40

0.87

0.00

0.21

0.81

0.20

0.62

45

0.94

0.00

0.21

0.84

0.09

0.32

48

1.00

0.00

0.21

0.84

0.08

0.34

30

0.65

0.00

0.21

0.84

0.08

0.34

35

0.76

0.00

0.21

0.84

0.08

0.34

40

0.87

0.00

0.21

0.84

0.09

0.32

45

0.94

0.00

cat
LFT - HAR - LGB
29
LFT - HAR - LGB
26
LFT - HAR - LGB
15
LFT - HAR - LGB
272
LFT - HAR - LGB
439
LFT - HAR - LGB
378
LFT - HAR - LGB
515
LFT - HAR - LGB
439
LFT - HAR - LGB
439
LFT - HAR - LGB
439
LFT - HAR - LGB
439
LFT - HAR - LGB
378
LFT - HAR - LGB
378
LFT - HAR - LGB
378
LFT - HAR - LGB
378
LFT - HAR - LGB
515
LFT - HAR - LGB
515
LFT - HAR - LGB
515
LFT - HAR - LGB
515
HRRSC - HLR - LSC
528
HRRSC - HLR - LSC
528
HRRSC - HLR - LSC
528
HRRSC - HLR - LSC
528
HRRSC - HLR - LSC
528

varDur

TLR

RLF

–
–

–
–

–
–

–
–
MIS - LAL - HAD
526.05
MIS - LAL - HAD
444.67
MIS - LAL - HAD
597.62
MIS - LAL - HAD
563.67
MIS - LAL - HAD
642.67
MIS - LAL - HAD
561
MIS - LAL - HAD
559.67
MIS - LAL - HAD
466
MIS - LAL - HAD
504
MIS - LAL - HAD
444.67
MIS - LAL - HAD
444.67
MIS - LAL - HAD
624.10
MIS - LAL - HAD
752.86
MIS - LAL - HAD
663.62
MIS - LAL - HAD
597.62
HRRSC - LAR - HAD
673.95
HRRSC - LAR - HAD
744.24
HRRSC - LAR - HAD
766.76
HRRSC - LAR - HAD
700.33
HRRSC - LAR - HAD
740

–
–

–
–

–
–

–
–
LFT - LSA - LRSC
439
LFT - LSA - LRSC
378
LFT - LSA - LRSC
515
LFT - LSA - LRSC
439
LFT - LSA - LRSC
439
LFT - LSA - LRSC
439
LFT - LSA - LRSC
439
LFT - LSA - LRSC
378
LFT - LSA - LRSC
378
LFT - LSA - LRSC
378
LFT - LSA - LRSC
378
LFT - LSA - LRSC
515
LFT - LSA - LRSC
515
LFT - LSA - LRSC
515
LFT - LSA - LRSC
515
LFT - LSA - LRSC
561
LFT - LSA - LRSC
540
LFT - LSA - LRSC
535
LFT - LSA - LRSC
558
LFT - LSA - LRSC
561

–
–

–
–

–
–

–
–
LFT - HAL - LGD
439
LFT - HAL - LGD
378
LFT - HAL - LGD
515
LFT - HAL - LGD
439
LFT - HAL - LGD
439
LFT - HAL - LGD
439
LFT - HAL - LGD
439
LFT - HAL - LGD
378
LFT - HAL - LGD
378
LFT - HAL - LGD
378
LFT - HAL - LGD
378
LFT - HAL - LGD
515
LFT - HAL - LGD
515
LFT - HAL - LGD
515
LFT - HAL - LGD
515
LFT - HAL - LGD
530
LFT - HAL - LGD
541
LFT - HAL - LGD
528
LFT - HAL - LGD
530
LFT - HAL - LGD
530

Keeping this perspective on skills into account, the MSLIB5 dataset
had to be adapted to be able to be used the varDur, TLR, and RLF
formulations, which require skill level information. The data was ex-
amined thoroughly and for 15 project instances, it is possible to create
a hierarchical skill-distribution by revising the skill-specific data. The
original 9 categorical skills are restructured and grouped into 6 new hi-
erarchical skills for which different levels are defined. Fig. 12 provides
an overview of how the old categorical skills have been restructured
into the new hierarchical skills.  Although the adapted data instances
do not explicitly reflect the skills and levels identified in the literature,
the  selected  skills  align  with  the  real-world  requirements  from  the
empirical data, ensuring the data remains relevant and can be used
for the considered problems. The new hierarchical structure considers
three  skill  levels  for  the  ‘‘Engineering’’  skill  and  two  skill  levels  for
‘‘Management’’  skill.  The  hierarchical  skill  levels  for  the  remaining
skills  are  set  at  the  midpoint  level  of 2 to  reduce  their  impact  on
the activity durations. However, the assignment of resources with the
‘‘Engineering’’ and ‘‘Management’’ skills could have an impact on the
duration of activities. This revision of MSLIB5 ensures that 19 of the
instances can be solved for the cat formulation and 15 instances for the

varDur, TLR, and RLF formulations.

In  a  second  adjustment,  the  projects  of  instances  1  to  3  were
combined  into  one  project  portfolio  consisting  of  209  activities  in
total,  which  makes  the  analysis  more  realistic  and  makes  the  in-
stances  interesting  for  priority  rules.  The 3 projects  were  combined
in  parallel  into  one  super  project,  representing  the  project  portfo-
lio,  making  the  network  structure  quite  parallel.  Additionally,  the 5
unique  workforces  from  instance,  1,  8,  9,  10,  and  11  are  selected
and added to the project portfolio to effectively obtain 5 new project
instances.  The  newly  created  instances  were  named  MSLIB_Set5_20
until MSLIB_Set5_39 and have been added to the MSLIB5 dataset. These
new adapted and extended instances have been made available and
can be downloaded from: https://www.projectmanagement.ugent.be/
research/project_scheduling/MSRCPSP.

Using the heuristic procedure, it becomes possible to make a quick
analysis  of  the  empirical  data.  The  companies  from  this  case  study
required  clear  managerial  insights  on  simple  yet  effective  rules  for
scheduling projects with multi-skilled resources. Therefore, a decision
tree  approach  is  employed  to  offer  a  straightforward  and  effective
model for selecting well performing priority rule combinations for the

15

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table A.1
Activity priority rules used in the heuristic procedure.
Nr

Abbreviation Name

EFT
EST
GCRWC
GPOP
GRES
GRPW
GRWC
HNR
HRRSC

1
2
3
4
5
6
7
8
9
10 HRSC

11 HSF

12 HSSA

13 HSSC

14 HSSS

15 HTSF

16 HTSRSC

17 HTSWC

18
19
20
21
22
23
24
25
26

27

28

29

30

31

32
33
34
35

36

LFS
LFT
LIS
LNR
LNRJ
LPF
LPT
LRPW
LRRSC

LRSC

LSF

LSSA

LSSC

LSSS

LST
LTS
LTSF
LTSRSC

LTSWC

37 MIS
38 MNRJ
39 MS/L
40 MSLK
41 MTS
42 MTSPT
43
44
45

SCUMRD
SPT
SRD

Earliest finish time
Earliest start time
Greatest cumulative resource work content
Greatest product of priorities
Greatest resource requirements
Greatest rank positional weight
Greatest resource work content
Highest Number of Resources
Highest Required Ranked Skill Criticality
Highest Ranked Skill Criticality
Highest Skill Factor
Highest Sum of Skill Availability
Highest Sum of Skill Criticality
Highest Sum of Skill Strength
Highest Total Skill Factor
Highest Total Successors’ Ranked Skill Criticality
Highest Total Skill Work Content
Latest float per successor
Latest finish time
Least immediate successors
Lowest Number of Resources
Least non-related jobs
Longest path following
Longest processing time
Least rank positional weight
Lowest Required Ranked Skill Criticality
Lowest Ranked Skill Criticality
Lowest Skill Factor
Lowest Sum of Skill Availability
Lowest Sum of Skill Criticality
Lowest Sum of Skill Strength
Latest start time
Least total successors
Lowest Total Skill Factor
Lowest Total Successors’ Ranked Skill Criticality
Lowest Total Skill Work Content
Most immediate successors
Most non related jobs
Most successors per level
Minimum slack
Most total successors
Most total successors processing time
Smallest cumulative resource demand
Shortest processing time
Smallest resource demand

𝑆𝑖 represents the set of immediate successor activities of activity 𝑖.
𝑖 represents the set of total successor activities of activity 𝑖.
𝑆 ′

Reference (equation)
Demeulemeester and Herroelen [7]
Demeulemeester and Herroelen [7]
Baskan [42]
Slowinski and Weglarz [43]
Kurtulus and Davis [44]
Hapke and Slowinski [45]
Slowinski and Weglarz [43]
max𝑖 𝑛𝑟𝑅𝑖
max𝑖
max𝑖
max𝑖 𝑆 𝐹𝑖
∑
max𝑖

𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑧𝑖𝑗 )

∑
∑

∑

∑

∑

max𝑖

max𝑖

max𝑖

𝑗 (𝑎𝑗 × 𝑧𝑖𝑗 )
𝑗 (𝑆 𝐶𝑗 × 𝑧𝑖𝑗 )
𝑗 (𝑆 𝑆𝑗 × 𝑧𝑖𝑗 )
(𝑆 𝐹𝑖)
∑

𝑆𝑖

∑

𝑆′
𝑖

𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )

max𝑖
max𝑖 𝑝𝑖 × ∑
Franck and Neumann [46]
Davis and Patterson [47]
Hapke and Slowinski [45]
max𝑖 𝑛𝑟𝑅𝑖
Cooper [48]
Slowinski and Weglarz [43]
Graham [49]
Hapke and Slowinski [45]
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )
min𝑖
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑧𝑖𝑗 )

∑

∑

min𝑖
min𝑖 𝑆 𝐹𝑖
∑
min𝑖

min𝑖

𝑗 (𝑎𝑗 × 𝑧𝑖𝑗 )
𝑗 (𝑆 𝐶𝑗 × 𝑧𝑖𝑗 )
𝑗 (𝑆 𝑆𝑗 × 𝑧𝑖𝑗 )

∑

∑

𝑆𝑖

𝑆′
𝑖

∑
∑

𝑆 𝐹𝑖
∑

𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑟𝑖𝑗 )

min𝑖
Kolisch [50]
Hapke and Slowinski [45]
min𝑖
min𝑖
min𝑖 𝑝𝑖 × ∑
Hapke and Slowinski [45]
Cooper [48]
Slowinski and Weglarz [43]
Davis and Patterson [47]
Olaguíbel and Goerlich [51]
Coelho and Valadares [52]
Yang [53]
Olaguíbel and Goerlich [51]
Thomas and Salhi [54]

projects in question . The decision tree implementation is discussed in
the following section.

6.3.  Decision tree  implementation

In Table B.1, the 40 priority rule combinations from each problem
are displayed. Despite being more manageable than the total possible
combinations, this number remains high. Therefore, it would be advan-
tageous to select promising rule combinations based on the indicators
and skill information of the considered project.

In order to select a well performing rule combination for a project
instance  with  a  specific  set  of  project  indicators,  a  decision  tree  is

constructed. To create this tree, available project parameters based on
the  network  topology  (𝐶 𝑁 𝐶 , 𝑂 𝑆 , 𝑆 𝑃 ),  skill  (𝑆 𝐹 , 𝑆 𝐹 𝛼 , 𝑆 𝑆 , 𝑆 𝑆 𝛼)  and
resource (#𝑅, 𝑅𝐴, 𝑅𝐴𝛼) information are used as input values for each
project instance. Additionally, the availability of skill and skill level
information is taken into account. The %𝐺 𝐴𝑃 of the individual rule
combinations from Table B.1 is used as a performance indicator for the
individual rules in their respective problem formulation.

The  decision  tree  is  constructed  using  the scikit-learn package  in
Python in which the training set contains 15% of the total data in-
stances  of  MSLIB.  Gini  impurities  are  used  in  order  to  create  splits
between nodes. There is a minimum of 4 samples required to ensure
a split on the nodes, while each leaf node requires a minimum of 100

16

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table A.2
Skill requirement priority rules used in the heuristic procedure.
Nr

Abbreviation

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

15

16

17

18

HAL

HAR

HLR

HRL

HSA

HSA𝑚𝑎𝑥

HSA𝑚𝑖𝑛

HSC

HSS
LAL

LAR

LLR

LRL

LSA

LSA𝑚𝑎𝑥

LSA𝑚𝑖𝑛

LSC

LSS

Name
Highest Available Levels
Highest Average Required Level

Highest Level Ratio

Highest Required Levels
Highest Skill-Availability
Highest Maximum Skill-Availability
Highest Minimum Skill-Availability
Highest Skill-Criticality
Highest Skill-Strength
Lowest Available Levels
Lowest Average Required Level

Lowest Level Ratio

Lowest Required Levels
Lowest Skill-Availability
Lowest Maximum Skill-Availability
Lowest Minimum Skill-Availability

Lowest Skill-Criticality
Lowest Skill-Strength

Equation

max𝑗

max𝑗

max𝑗

∑

∑

∑

𝑘 𝑏𝑙𝑗 𝑘
𝑙 𝑟𝑖𝑗 𝑙
∑

𝑖
𝑎𝑚𝑎𝑥
𝑗
𝑙 𝑟𝑖𝑗 𝑙
∑
𝑖
𝑘 𝑏𝑙𝑗 𝑘
∑
∑

𝑙 𝑟𝑖𝑗 𝑙

𝑗

∑
𝑖

max𝑗
max𝑗 𝑎𝑗
max𝑗 𝑎𝑚𝑎𝑥
max𝑗 𝑎𝑚𝑖𝑛
max𝑗 𝑆 𝐶𝑗
max𝑗 𝑆 𝑆𝑗
∑
min𝑗

𝑗

min𝑗

min𝑗

∑
𝑖

min𝑗
min𝑗 𝑎𝑗
min𝑗 𝑎𝑚𝑎𝑥
min𝑗 𝑎𝑚𝑖𝑛

𝑗

𝑗

min𝑗 𝑆 𝐶𝑗
min𝑗 𝑆 𝑆𝑗

∑

∑

𝑖
∑

𝑘 𝑏𝑙𝑗 𝑘
𝑙 𝑟𝑖𝑗 𝑙
∑

𝑖
𝑎𝑚𝑎𝑥
𝑗
𝑙 𝑟𝑖𝑗 𝑙
∑
𝑘 𝑏𝑙𝑗 𝑘
∑

𝑙 𝑟𝑖𝑗 𝑙

samples. The resulting decision tree is visually represented in Fig. 13.
The decision tree first checks which constraints and skill informa-
tion are available in the project. If a project only considers the basic
workforce  skills  and  activity  requirements,  disregarding  skill  levels,
the  rule  combinations  from  the  cat  formulation  will  be  used.  When
a company involves skill levels or something similar such as experi-
ence  in  their  activity  requirements,  the  rule  combinations  from  the
three other formulations can be considered. When the skill levels of
assigned resources have an impact on the duration of activities, the
rule combinations from the varDur formulation will be applied. The
rule combinations from the TLR formulation are implemented when
activities required skills at a specific skill level. If activities require skills
at a level higher than a specific threshold, rule combinations from the
RLF formulation are employed. Next the tree considers project specific
indicators before identifying the best performing rule for these settings.
The tree has 9 leaf nodes, which each contain an unique priority rule
combination.

From a managerial perspective, calculating the project indicators
is  straightforward  which  makes  the  implementation  of  the  decision
tree easy in a project environment.  Its practical application is demon-
strated  by  solving  the  adapted  MSLIB5  instances  from  Section 6.2,
where project indicators guide the tree to select effective priority rule
combinations.  The  obtained  makespan  of  each  instance,  along  with
selected rules and project parameters, are summarized in Table 8.

7.  Conclusions

The Multi-Skilled Resource-Constrained Project Scheduling Problem
(MSRCPSP)  is  an  NP-hard  problem  that  requires  activity  scheduling
and  the  assignment  of  multi-skilled  resources  to  these  activities.  In

17

contrast to the Resource-Constrained Project Scheduling Problem, ac-
tivities  in  the  MSRCPSP  have  direct  requirements  for  skills  instead
of requirements for anonymous resources. In the literature, advanced
meta-heuristic procedures are often employed to obtain near optimal
solutions,  such  as  the  hybrid  genetic  algorithm  of  Snauwaert  and
Vanhoucke [27].

However, this paper shows that it is possible to obtain good solu-
tions with the use of simple heuristic priority rules. A parallel schedule
generation  scheme  is  provided  which  uses  activity  priority  rules  to
schedule activities, while using a new assignment procedure to assign
resources to these activities. The assignment procedure uses two types
of priority rules to decide which resource is assigned to which require-
ment of the selected activity. One rule prioritizes skill requirements,
while the other rule focuses on resources. By combining these two rule
types,  it  becomes  possible  that  the  heuristic  generates  an  infeasible
solution. The three types of priority rules are combined to solve project
instances for four MSRCPSP formulations. New priority rules are de-
veloped which consider skill-specific values and an extensive analysis
on the solution quality of existing and new priority rules is provided.
Well performing priority rule combinations are selected and used to
solve  project  instances  of  the  dataset,  developed  by  Snauwaert  and
Vanhoucke [13]. For this dataset the heuristic is able to obtain new
best  known  solutions.  Additionally,  the  heuristic  is  able  to  generate
numerous solutions of equal quality as the existing best-known solu-
tions, although in a more timely manner. The practical applicability of
the presented heuristic is validated by implementing a decision tree to
select well performing rule combinations which are then used to solve
an empirical dataset.

Future  research  could  focus  on  how  the  infeasibility  of  project
instances is related to the hardness of solving these project instance.
The provided heuristic procedure could be implemented in advanced
meta-heuristics, for example to generate initial solutions of good qual-
ity. Additionally, the assignment procedure provides a new method of
assigning resources to activities which can be adapted to a local search
technique in more advanced algorithms.

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table A.3
Resource priority rules used in the heuristic procedure.
Nr

Abbreviation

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
15

16

17

18
19
20
21
22

23

24

25
26
27
28

29
30
31
32

33

34

35

HAD
HARC
HAWFD
HB
HBC

HBCAD

HBPERC

HBRC
HGB
HGD
HRD

HRSC

HRW
HSC
HTD

HTND

HWFB

LAD
LARC
LAWFD
LB
LBC

LBCAD

LBPERC

LBRC
LGB
LGD
LRD

LRSC
LRW
LSC
LTD

LTND

LWFB

RPOP

Name
Highest average depth
Highest advanced resource criticality
Highest Average WorkForce Depth
Highest breadth first
Highest Breadth Compatibility
Highest Breadth Corrected Average Depth

Highest Breadth Percentage
Highest basic resource criticality
Highest grouped breadth
Highest Grouped Depth
Highest Ranked Depth
Highest Ranked Skill Criticality
Highest resource weight first
Highest Skill Criticality
Highest Total Depth
Highest total negative depth
Highest WorkForce Breadth
Lowest average depth
Lowest advanced resource criticality
Lowest Average WorkForce Depth
Lowest breadth first
Lowest Breadth Compatibility
Lowest Breadth Corrected Average Depth

Lowest Breadth Percentage
Lowest basic resource criticality
Lowest grouped breadth
Lowest Grouped Depth
Lowest Ranked Depth
Lowest Ranked Skill Criticality
Lowest resource weight first
Lowest Skill Criticality
Lowest Total Depth
Lowest total negative depth
Lowest WorkForce Breadth
Resource Product of Priorities

Reference (equation)
Snauwaert and Vanhoucke [27]
Snauwaert and Vanhoucke [27]
𝑗 𝑦𝑗 𝑘 × ∑
𝑘′ 𝑑𝑗 𝑘′
max𝑘
Almeida et al. [24]
max𝑘 𝐵 𝐶𝑘
max𝑘

∑

𝑗 (𝑦𝑗 𝑘×𝑑𝑗 𝑘)
𝑏2
𝑘

∑

∑

)

∑

∑

∑
∑

∑
∑

𝑗 (𝑦𝑗 𝑘 ×

𝑖(𝑧𝑖𝑗 )
max𝑘
𝑛
Snauwaert and Vanhoucke [27]
Snauwaert and Vanhoucke [27]
𝑗 (𝑅𝑆 𝐶 2
𝑗 × 𝑑𝑗 𝑘)
max𝑘
𝑗 (𝑦𝑗 𝑘 × 𝑑𝑗 𝑘 × 𝑅𝑆 𝐶𝑗 )
max𝑘
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑦𝑗 𝑘)
max𝑘
Almeida et al. [24]
𝑗 (𝑆 𝐶𝑗 × 𝑦𝑗 𝑘)
max𝑘
𝑗 (𝑦𝑗 𝑘 × 𝑑𝑗 𝑘)
max𝑘
Snauwaert and Vanhoucke [27]
max𝑘
Snauwaert and Vanhoucke [27]
Snauwaert and Vanhoucke [27]
𝑗 𝑦𝑗 𝑘 × ∑
𝑘′ 𝑑𝑗 𝑘′
min𝑘
Almeida et al. [24]
min𝑘 𝐵 𝐶𝑘
min𝑘

𝑗 𝑦𝑗 𝑘×𝑎𝑗
𝑏𝑘

𝑗 (𝑦𝑗 𝑘×𝑑𝑗 𝑘)
∑
𝑏2
𝑘

∑

∑

∑

)

∑

∑

∑
∑

𝑗 (𝑦𝑗 𝑘 ×

𝑖(𝑧𝑖𝑗 )
min𝑘
𝑛
Snauwaert and Vanhoucke [27]
Snauwaert and Vanhoucke [27]
𝑗 (𝑅𝑆 𝐶 2
𝑗 × 𝑑𝑗 𝑘)
min𝑘
𝑗 (𝑦𝑗 𝑘 × 𝑑𝑗 𝑘 × 𝑅𝑆 𝐶𝑗 )
min𝑘
𝑗 (𝑅𝑆 𝐶𝑗 × 𝑦𝑗 𝑘)
min𝑘
Almeida et al. [24]
𝑗 (𝑆 𝐶𝑗 × 𝑦𝑗 𝑘)
min𝑘
𝑗 (𝑦𝑗 𝑘 × 𝑑𝑗 𝑘)
min𝑘
Snauwaert and Vanhoucke [27]
𝑗 𝑦𝑗 𝑘×𝑎𝑗
∑
min𝑘
𝑏𝑘
max𝑘(𝑅𝑊𝑘 × 𝑅𝐶 𝑏

𝑘 × 𝑅𝐶 𝑎
𝑘 )

∑
∑

CRediT authorship contribution statement

Guillaume Vermeire: Writing – original draft, Validation, Method-
ology, Investigation, Formal analysis, Conceptualization. Mario Van-
houcke: Writing – original draft, Validation, Supervision, Project ad-
ministration, Methodology, Funding acquisition, Formal analysis, Con-
ceptualization.

to literature is given which refers to the initial publication wherein the
respective priority rule is introduced. For the newly developed rules
the mathematical equation is given. The activity-, skill-, and resource
priority rules are displayed in Tables A.1, A.2, and A.3 respectively. In
these tables, the indexes 𝑖 ∈ 𝑁, 𝑗 ∈ 𝑆, 𝑙 ∈ 𝐿 and 𝑘, 𝑘′ ∈ 𝑅 will be used
to denote the activities, skill requirements, skill levels, and resources
respectively.

Declaration of competing interest

Appendix B

The  authors  declare  that  they  have  no  known  competing  finan-
cial  interests  or  personal  relationships  that  could  have  appeared  to
influence the work reported in this paper.

Acknowledgments

We acknowledge the funding provided by the Faculty of Economics

and Business Administration at Ghent University.

Table B.1 displays the 40 selected rule combinations for Experiment
3 for each considered MSRCPSP variant, presented as (activity priority
rule - skill priority rule - resource priority rule). Each added rule com-
bination represents the rule combination which provides the biggest
cumulative improvement in performance compared to the previous rule
combinations.  The  first  added  rule  combination  thus  represents  the
rule combination which has the best average performance out of the
considered rule combinations.

Appendix A

In this appendix, all the considered priority rules which are used in
the heuristic are provided. This includes existing and newly developed
priority rules for the objects. For the existing priority rules the reference

Data availability

The data is available on a website.

18

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

Table B.1
Selected rule combinations in order of addition to the pairs.
Added rules
varDur
MIS - LAL - HAD
MTS - LAR - HAD
HRRSC - LAR - HAD
LPT - LSS - HAD
HTSF - LSA - HAD
LPF - LSA - RPOP
HRSC - LAL - HAD
LNR - HSC - HAD
LFT - LAR - HAD
EFT - LAR - HAD
GRWC - LSC - LARC
HTSRSC - LSS - HAD
HSF - HLR - LBRC
GRPW - LAR - HAD
GCRWC - LAL - HAD
LPF - LSA - LGB
LSSS - HSA𝑚𝑖𝑛 - LARC
EST - LAR - HAD
MTSPT - LSA - HAD
LNRJ - HSC - HAD
HRRSC - HSA𝑚𝑖𝑛 - LARC
LPF - HSC - HAD
MSLK - LAR - HAD
LRRSC - LSS - LARC
LTS - HLR - LBRC
LFT - LSA - RPOP
MIS - LSA - RPOP
MTSPT - LSA - LBRC
HSSA - LAR - HAD
HTSF - HLR - LBRC
HTSWC - LAR - HAD
HSF - LAL - HAD
GRPW - LRL - LARC
LIS - HSC - HAD
LPT - LSA - RPOP
GCRWC - HSA𝑚𝑖𝑛 - LGB
LNR - LSA - LBRC
LRRSC - LAR - HAD
MTSPT - LAR - HAD
GCRWC - LSS - LARC

cat
LFT - HAR - LGB
HRRSC - HLR - LSC
HTSRSC - LAL - LBRC
GCRWC - LSA𝑚𝑖𝑛 - LGB
LST - HSC - LGD
LNRJ - LAR - HWFB
GRWC - LAR - HWFB
HTSF - HLR - LARC
LSSS - HSA𝑚𝑖𝑛 - LGB
LPF - HLR - HBCAD
GPOP - HLR - LARC
EFT - HSC - LGD
MTSPT - HLR - LARC
GRPW - HSC - HBCAD
HSSC - LSA𝑚𝑖𝑛 - LGB
LNRJ - HLR - RPOP
HTSRSC - LAR - HWFB
MTSPT - LAR - HWFB
HSSC - HLR - LGD
HSF - HLR - RPOP
GRES - LAR - HWFB
MTSPT - LSA𝑚𝑖𝑛 - LGB
HTSWC - HLR - LGD
LFT - LAL - LBRC
HNR - HLR - LSC
HSSC - HLR - RPOP
LSSA - HLR - LGD
HTSWC - HLR - HBCAD
HTSRSC - HLR - LGD
HRRSC - HLR - LGD
HSF - HLR - HBCAD
MS/L - HLR - LGD
LPF - HLR - LARC
LPF - LAL - HAD
MTSPT - HLR - LGD
MTS - LAR - HWFB
MSLK - HLR - LGD
MSLK - LAL - LBRC
LFT - HLR - RPOP
MIS - HLR - LSC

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
15
16
17
18
19
20
21
22
23
24
25
26
27
28
29
30
31
32
33
34
35
36
37
38
39
40

TLR
LFT - LSA - LRSC
HRRSC - HSS - LRSC
MTSPT - HSS - LGB
HTSF - LSA - LRW
HTSRSC - HSA𝑚𝑖𝑛 - LSC
HNR - LSA - LB
LST - LSA - LAWFD
EST - LSA - LGB
GCRWC - LSA𝑚𝑖𝑛 - LSC
EFT - LSA - LBPERC
HSSC - LSA - LRSC
LTSF - HSS - LSC
MSLK - LSA - LRW
GRES - HSS - LSC
LSSS - LSA - LGB
LPF - LSA𝑚𝑖𝑛 - LSC
HTSRSC - LSA - LGB
HSSA - LSA - LBPERC
HRRSC - LSA - LAWFD
GRPW - LSA - LGB
GRWC - LSA - LRW
GPOP - LSA - LGB
HTSWC - LSA𝑚𝑖𝑛 - LSC
LTS - LSA - LAWFD
LPT - LSA - LGB
MSLK - HSA𝑚𝑖𝑛 - LSC
LPF - LSA - LBPERC
LNRJ - LSA - LAWFD
HSF - HSS - LSC
LPF - LSA - LRSC
HNR - HSA𝑚𝑖𝑛 - LSC
HNR - LSA - LBPERC
LSSC - HSS - LGB
HSSS - HSA𝑚𝑖𝑛 - LSC
HTSRSC - LSA - LAWFD
LTSF - LSA - LGB
LSF - LSA - LAWFD
LNRJ - LSA - LGB
GCRWC - LSA - LBPERC
MTS - LSA - LAWFD

RLF
LFT - HAL - LGD
HSF - LAL - LTD
GCRWC - HSS - LGD
HRRSC - LSS - LRD
HTSRSC - LAL - LTD
MIS - LSC - LGD
LIS - LSC - LGD
MTSPT - LSC - LGD
HTSF - LSA - LRD
GCRWC - LAL - LTD
LNRJ - LAL - LTD
HTSWC - LSS - LRD
HSF - LSA - LRD
GRES - LLR - LRD
LNR - HSA𝑚𝑖𝑛 - LGD
GRPW - HSA𝑚𝑖𝑛 - LRD
HTSRSC - HAL - LGD
LPF - LSC - LGD
HNR - LAL - LTD
EFT - LAL - LTD
LSSA - LRL - LRD
MIS - LAL - LTD
HSSC - HAL - LGD
GRWC - LRL - LRD
GPOP - LSC - LGD
MNRJ - LAL - LTD
MSLK - LRL - LRD
MTS - LAL - LTD
LTSRSC - LSA - LRD
MTS - LSC - LGD
LST - LSA - LRD
GRPW - LAL - LTD
LSF - LSC - LGD
HRRSC - LSC - LGD
LPT - HAL - LGD
HNR - HAL - LGD
HSSC - HSA𝑚𝑖𝑛 - LRD
HTSF - LAL - LTD
GRWC - HAL - LGD
LST - LAL - LTD

References

[1] J.  Blazewicz,  J.  Lenstra,  A.  Kan,  Scheduling  subject  to  resource  constraints:
classification and complexity, Discrete Appl. Math. 5 (1) (1983) 11–24.
[2] R. Kolisch, Serial and parallel resource-constrained project scheduling methods
revisited:  Theory  and  computation,  European  J.  Oper.  Res.  90  (2)  (1996)
320–333.

[3] W.  Guo,  M.  Vanhoucke,  J.  Coelho,  J.  Luo,  Automatic  detection  of  the  best
performing priority rule for the resource-constrained project scheduling problem,
Expert Syst. Appl. 167 (2021) 114116.

[4] M. Ðumić, D. Jakobović, Ensembles of priority rules for resource constrained

project scheduling problem, Appl. Soft Comput. 110 (2021) 107606.

[5] M.  Ðumić,  D.  Šišejković,  R.  Čorić,  D.  Jakobović,  Evolving  priority  rules  for
resource  constrained  project  scheduling  problem  with  genetic  programming,
Future Gener. Comput. Syst. 86 (2018) 211–221.

[6] J. Luo, M. Vanhoucke, J. Coelho, W. Guo, An efficient genetic programming
approach  to  design  priority  rules  for  resource-constrained  project  scheduling
problem, Expert Syst. Appl. 198 (2022) 116753.

[7] E. Demeulemeester, W. Herroelen, Project Scheduling: A Research Handbook,

Springer, 2002.

[8] R. Pellerin, N. Perrier, F. Berthaut, A survey of hybrid metaheuristics for the
resource-constrained  project  scheduling  problem,  European  J.  Oper.  Res.  280
(2) (2020) 395–416.

[9] S. Hartmann, D. Briskorn, An updated survey of variants and extensions of the
resource-constrained  project  scheduling  problem,  European  J.  Oper.  Res.  297
(2022) 1–14.

[10] E. Néron, Lower bounds for the multi-skill project scheduling problem, in: The
Eighth International Workshop in Project Management and Scheduling, 2002,
pp. 274–277.

[11] O.  Bellenguez-Morineau,  E.  Néron,  Lower  bounds  for  the  multi-skill  project
scheduling  problem  with  hierarchical  levels  of  skills,  in:  Proceedings  of  the
5th International Conference on Practice and Theory of Automated Timetabling,
2004, pp. 229–243.

[12] I.  Correia,  L.L.  Lourenço,  F.S.  da  Gama,  Project  scheduling  with  flexible
resources: Formulation and inequalities, OR Spectrum 34 (2012) 635–663.
[13] J. Snauwaert, M. Vanhoucke, A classification and new benchmark instances for
the multi-skilled resource-constrained project scheduling problem, European J.
Oper. Res. 307 (2023) 1–19.

[14] J. Snauwaert, M. Vanhoucke, Mathematical formulations for project scheduling
problems with categorical and hierarchical skills, Comput. Ind. Eng. 169 (2022)
108147.

[15] B. Afshar-Nadjafi, Multi-skilling in scheduling problems: A review on models,

methods and applications, Comput. Ind. Eng. 151 (2021).

[16] O.  Bellenguez-Morineau,  E.  Néron,  A  branch-and-bound  method  for  solving
multi-skill project scheduling problem, RAIRO - Oper. Res. 41 (2007) 155–170.
[17] W.J. Gutjahr, S. Katzensteiner, P. Reiter, C. Stummer, M. Denk, Competence-
driven project portfolio selection, scheduling and staff assignment, CEJOR Cent.
Eur. J. Oper. Res. 16 (2008) 281–306.

[18] V.  Yannibelli,  A.  Amandi,  Project  scheduling:  A  multi-objective  evolutionary
algorithm that optimizes the effectiveness of human resources and the project
makespan, Eng. Optim. 45 (1) (2012) 45–65.

[19] V. Yannibelli, A. Amandi, Hybridizing a multi-objective simulated annealing al-
gorithm with a multi-objective evolutionary algorithm to solve a multi-objective
project scheduling problem, Expert Syst. Appl. 40 (7) (2013) 2421–2434.
[20] M.E.  Skowronski,  P.B.  Myszkowski,  L.  Podlodowski,  Novel  heuristic  solutions
for  multi-skill  resource-constrained  project  scheduling  problem,  in:  Federated
Conference on Computer Science and Information Systems, 2013, pp. 159–166.
[21] H. Nie, B. Liu, P. Xie, Z. Liu, H. Yang, A cuckoo search algorithm for scheduling

multiskilled workforce, J. Netw. 9 (5) (2014) 1346–1353.

19

G. Vermeire and M. Vanhoucke

Applied Soft Computing 171 (2025) 112776

[36] R. Kolisch, A. Sprecher, A. Drexl, Characterization and generation of a general
class of resource-constrained project scheduling problems, Manage. Sci. 41 (10)
(1995) 1693–1703.

[37] K. Li, R. Willis, An iterative scheduling technique for resource-constrained project

scheduling, European J. Oper. Res. 56 (3) (1992) 370–379.

[38] J.  Snauwaert,  M.  Vanhoucke,  A  solution  framework  for  multi-skilled  project
scheduling problems with hierarchical skills, J. Sched. (2025) in press.
[39] M. Vanhoucke, J. Coelho, D. Debels, B. Maenhout, L.V. Tavares, An evaluation
of  the  adequacy  of  project  network  generators  with  systematically  sampled
networks, European J. Oper. Res. 187 (2008) 511–524.

[40] A.  Dainty,  M.I.  Cheng,  D.  Moore,  Competency-based  model  for  predicting
construction project managers’ performance, J. Manag. Eng. 21 (2005).
[41] A.H. van Heerden, M.B. Jelodar, G. Chawynski, S. Ellison, A study of the soft

skills possessed and required in the construction sector, Buildings 13 (2023).

[42] O.  Baskan,  Optimization  Algorithms:  Methods  and  Applications,  Intechopen,

2016.

[43] R. Slowinski, J. Weglarz, Advances in Project Scheduling, Elsevier, 1989.
[44] I. Kurtulus, E.W. Davis, Multi-project scheduling: Categorization of heuristic rules

performance, Manage. Sci. 28 (2) (1982) 161–172.

[45] M. Hapke, R. Slowinski, Fuzzy priority heuristics for project scheduling, Fuzzy

Sets and Systems 83 (3) (1996) 291–299.

[46] B.  Franck,  K.  Neumann,  Priority-rule  methods  for  the  resource-constrained
project scheduling problem with minimal and maximal time lags–an empirical
analysis,  in:  The  5th  International  Workshop  on  Project  Management  and
Scheduling, 1996, pp. 88–91.

[47] Davis,  Patterson,  A  comparison  of  heuristic  and  optimum  solutions  in

resource-constrained project scheduling, Manage. Sci. 21 (8) (1975) 944–955.

[48] D.F.  Cooper,  Heuristics  for  scheduling  resource-constrained  projects:  An

experimental investigation, Manage. Sci. 22 (1976) 1175–1288.

[49] R.L. Graham, Bounds on multiprocessing timing anomalies, SIAM J. Appl. Math.

17 (2) (1969) 416–429.

[50] R. Kolisch, Project Scheduling Under Resource Constraints, Physica, Heidelberg,

1995.

[51] R.A.-V. Olaguíbel, J.M.T. Goerlich, Heuristic algorithms for resource-constrained
project scheduling: A review and an empirical analysis, Adv. Proj. Sched. (1989)
113–134.

[52] J.  Coelho,  L.T.  Valadares,  Comparative  analysis  on  approximation  algorithms
for the resource constrained project scheduling problem, in: PMS2002, Eighth
International Workshop on Project Management, 2002, p. 6.

[53] K.-K.  Yang,  A  comparison  of  dispatching  rules  for  executing  a  resource-
constrained  project  with  estimated  activity  durations,  Omega  26  (1998)
729–738.

[54] Thomas, Salhi, An investigation into the relationship of heuristic performance
with network-resource characteristics, J. Oper. Res. Soc. 48 (1997) 34–43.

[22] P.B. Myszkowski, M.E. Skowroński, Ł.P. Olech, K. Oślizło, Hybrid ant colony op-
timization in solving multi-skill resource-constrained project scheduling problem,
Soft Comput. 19 (2015) 3599–3619.

[23] X. Zheng, L. Wang, H. Zheng, A knowledge-based fruit fly optimization algorithm
for  multi-skill  resource-constrained  project  scheduling  problem,  in:  Chinese
Control Conference, IEEE Computer Society, 2015, pp. 2615–2620.

[24] B.F. Almeida, I. Correia, F. Saldanha-Da-Gama, Priority-based heuristics for the
multi-skill resource constrained project scheduling problem, Expert Syst. Appl.
57 (2016) 91–103.

[25] H.  Maghsoudlou,  B.  Afshar-Nadjafi,  S.T.  Akhavan  Niaki,  Multi-skilled  project
scheduling with level-dependent rework risk; three multi-objective mechanisms
based on cuckoo search, Appl. Soft Comput. 54 (2017) 46–61.

[26] B.F.  Almeida,  I.  Correia,  F.  Saldanha-Da-Gama,  A  biased  random-key  genetic
algorithm for the project scheduling problem with flexible resources, TOP (2018)
1–26.

[27] J. Snauwaert, M. Vanhoucke, A new algorithm for resource-constrained project
scheduling with breadth and depth of skills, European J. Oper. Res. 292 (2021)
43–59.

[28] Y. Yu, Z. Xu, S. Zhao, A two-stage algorithm based on 12 priority rules for
the stochastic distributed resource-constrained multi-project scheduling problem
with multi-skilled staff, IEEE Access 11 (2023) 29554–29565.

[29] Wang, C. Di, L. Shixin, Z. Qingfu, An instance generator for project scheduling
problems with multi-skilled personnel constraints, in: 24th Chinese Control and
Decision Conference, 2012, pp. 3430–3435.

[30] B.F. Almeida, I. Correia, F. Saldanha-Da-Gama, An instance generator for the
multi-skill  resource-constrained  project  scheduling  problem,  2015,  Faculdade
de  Ciências  da  Universidade  de  Lisboa-Centro  de  Matemática,  Aplicações
Fundamentais e Investigação Operacional.

[31] P.B.  Myszkowski,  M.E.  Skowroński,  K.  Sikora,  A  new  benchmark  dataset  for
multi-skill resource-constrained project scheduling problem, in: Federated Con-
ference on Computer Science and Information Systems, Institute of Electrical and
Electronics Engineers Inc., 2015, pp. 129–138.

[32] M.E. Skowronski, P.B. Myszkowski, P.K. Marcin Adamski, Tabu search approach
for multi–skill resource–constrained project scheduling problem, in: Federated
Conference on Computer Science and Information Systems, 2013, pp. 153–158.
[33] M.E.  Skowronski,  P.B.  Myszkowski,  Specialized  genetic  operators  for  multi-
skill  resource-constrained  project  scheduling  problem,  in:  19th  International
Conference on Soft Computing - Mendel, 2013, pp. 57–62.

[34] P.B. Myszkowski, M. Laszczyk, Investigation of benchmark dataset for many-
objective multi-skill resource constrained project scheduling problem, Appl. Soft
Comput. 127 (2022) 109253.

[35] R.  Kolisch,  A.  Sprecher,  PSPLIB  -  a  project  scheduling  problem  library:  OR
software - ORSEP operations research software exchange program, European J.
Oper. Res. 96 (1) (1997) 205–216.

20

