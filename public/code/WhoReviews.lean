def Sorted (out : List Nat) : Prop :=
  out.Pairwise (· ≤ ·)

def dropAll (_ : List Nat) : List Nat := []

theorem passes (input : List Nat) :
    Sorted (dropAll input) := .nil

def SortSpec (input out : List Nat) : Prop :=
  Sorted out ∧ out.Perm input

example : ¬ SortSpec [3, 1, 1] (dropAll [3, 1, 1]) := by
  intro ok
  cases ok.2.length_eq

theorem sort_correct (input : List Nat) :
    SortSpec input input.mergeSort := by
  refine ⟨?_, List.mergeSort_perm input _⟩
  have ordered := List.pairwise_mergeSort
    (le := fun left right : Nat => decide (left ≤ right))
    (by simp; omega) (by simp; omega) input
  simpa [Sorted] using ordered

#eval dropAll [3, 1, 1]
#eval [3, 1, 1].mergeSort

structure Post where
  day : Nat
  part : Nat
  deriving DecidableEq

def ByDay (left right : Post) : Prop :=
  left.day ≤ right.day

def ByDayWith (tieBreak : Post → Post → Prop) (left right : Post) : Prop :=
  left.day < right.day ∨
  (left.day = right.day ∧ tieBreak left right)

theorem refines {posts : List Post} {tieBreak : Post → Post → Prop}
    (ok : posts.Pairwise (ByDayWith tieBreak)) :
    posts.Pairwise ByDay := by
  apply ok.imp
  intro left right rule
  exact rule.elim Nat.le_of_lt (fun tie => Nat.le_of_eq tie.1)

def ByPart := ByDayWith (fun left right => left.part ≤ right.part)

def home : List Post := [⟨21, 1⟩, ⟨21, 3⟩, ⟨21, 2⟩]
def reading : List Post := [⟨21, 1⟩, ⟨21, 2⟩, ⟨21, 3⟩]

example : home.Perm reading := by decide
example : home.Pairwise ByDay := by simp [home, ByDay]
example : ¬ home.Pairwise ByPart := by simp [home, ByPart, ByDayWith]
example : reading.Pairwise ByPart := by simp [reading, ByPart, ByDayWith]
example : reading.Pairwise ByDay := by
  apply refines (tieBreak := fun left right => left.part ≤ right.part)
  simp [reading, ByDayWith]

#print axioms passes
#print axioms sort_correct
#print axioms refines
