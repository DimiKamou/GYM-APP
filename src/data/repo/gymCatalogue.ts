/**
 * The gym's own exercise list, as `011_powerhouse_catalogue.sql` writes it — for the demo only;
 * a gym with a database reads its exercises from there. Copied row for row, and
 * `gymCatalogue.test.ts` fails when the two disagree: the demo exists so a coach can try the
 * app with the exercises they will find in it.
 */

import { catalogueId, muscleGroupIdOf, type SeedData } from '@/data/repo/seed'
import type { Equipment, Exercise, ExerciseCategory, ExerciseMuscle, SetKind } from '@/domain/types'

export interface GymCatalogueRow {
  name: string
  /** One tool: fixed by the name. Several: the coach picks at log time. */
  options: Equipment[]
  kind: SetKind
  category: ExerciseCategory
  rest: number
  primary: string
  secondary: string[]
  /** The 002 catalogue number of the same movement, whose history this one continues. */
  continues?: number
}

export const GYM_CATALOGUE: readonly GymCatalogueRow[] = [
  { name: 'Bench Press', options: ['barbell', 'dumbbell', 'smith'], kind: 'weight_reps', category: 'upper', rest: 180, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'], continues: 1 },
  { name: 'Incline Bench Press', options: ['barbell', 'dumbbell', 'smith'], kind: 'weight_reps', category: 'upper', rest: 150, primary: 'στηθοσ', secondary: ['ωμοι', 'τρικεφαλοι'], continues: 9 },
  { name: 'Dumbbell Fly', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 75, primary: 'στηθοσ', secondary: ['ωμοι'] },
  { name: 'Incline Dumbbell Fly', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 75, primary: 'στηθοσ', secondary: ['ωμοι'] },
  { name: 'High Cable Fly', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'στηθοσ', secondary: ['ωμοι'] },
  { name: 'Low Cable Fly', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'στηθοσ', secondary: ['ωμοι'] },
  { name: 'Mid Cable Fly', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'στηθοσ', secondary: ['ωμοι'] },
  { name: 'Seated Cable Chest Press', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'] },
  { name: 'Standing Cable Chest Press', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'] },
  { name: 'Push-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'] },
  { name: 'Incline Push-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'] },
  { name: 'Decline Push-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'στηθοσ', secondary: ['ωμοι', 'τρικεφαλοι'] },
  { name: 'Chest Dip', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 120, primary: 'στηθοσ', secondary: ['τρικεφαλοι', 'ωμοι'] },
  { name: 'Low Row', options: ['dumbbell', 'barbell', 'kettlebell'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι', 'ραχιαιοι'] },
  { name: 'High Row', options: ['dumbbell', 'barbell', 'kettlebell'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['ωμοι', 'τραπεζοειδεισ'] },
  { name: 'Reverse Fly', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'πλατη', secondary: ['ωμοι', 'τραπεζοειδεισ'] },
  { name: 'T-Bar Row', options: ['barbell', 'machine'], kind: 'weight_reps', category: 'upper', rest: 120, primary: 'πλατη', secondary: ['τραπεζοειδεισ', 'δικεφαλοι'] },
  { name: 'One-Arm Row', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Lat Pulldown', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'], continues: 2 },
  { name: 'Close-Grip Lat Pulldown', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Cable Low Row', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι', 'τραπεζοειδεισ'], continues: 10 },
  { name: 'Cable High Row', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['τραπεζοειδεισ', 'ωμοι'] },
  { name: 'Seated Double Cable Lat Pulldown', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Cable Reverse Fly', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'πλατη', secondary: ['ωμοι', 'τραπεζοειδεισ'] },
  { name: 'One-Arm Cable Row', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'One-Arm Lat Pulldown', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Pull-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 120, primary: 'πλατη', secondary: ['δικεφαλοι', 'τραπεζοειδεισ'], continues: 11 },
  { name: 'Chin-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 120, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Equalizer Pull-Up', options: ['equalizer'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι', 'τραπεζοειδεισ'] },
  { name: 'Equalizer Chin-Up', options: ['equalizer'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'πλατη', secondary: ['δικεφαλοι'] },
  { name: 'Squat', options: ['barbell', 'dumbbell', 'smith', 'kettlebell', 'bodyweight', 'bosu', 'trap_bar'], kind: 'weight_reps', category: 'lower', rest: 180, primary: 'τετρακεφαλοι', secondary: ['γλουτοι', 'προσαγωγοι'], continues: 3 },
  { name: 'Isometric Squat', options: ['bodyweight'], kind: 'duration', category: 'lower', rest: 60, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Sumo Squat', options: ['barbell', 'dumbbell', 'smith', 'kettlebell', 'bodyweight', 'trap_bar'], kind: 'weight_reps', category: 'lower', rest: 150, primary: 'τετρακεφαλοι', secondary: ['προσαγωγοι', 'γλουτοι'] },
  { name: 'Deadlift', options: ['barbell', 'dumbbell', 'smith', 'kettlebell', 'bodyweight', 'trap_bar'], kind: 'weight_reps', category: 'lower', rest: 180, primary: 'γλουτοι', secondary: ['οπισθιοι', 'ραχιαιοι'], continues: 16 },
  { name: 'Romanian Deadlift', options: ['barbell', 'dumbbell', 'smith', 'kettlebell', 'bodyweight', 'trap_bar'], kind: 'weight_reps', category: 'lower', rest: 150, primary: 'οπισθιοι', secondary: ['γλουτοι', 'ραχιαιοι'], continues: 4 },
  { name: 'One-Leg Deadlift', options: ['barbell', 'dumbbell', 'kettlebell'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'οπισθιοι', secondary: ['γλουτοι', 'σταθεροποιηση'] },
  { name: 'Rear Lunge', options: ['barbell', 'dumbbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Front Lunge', options: ['barbell', 'dumbbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Hip Thrust', options: ['barbell', 'sandbag', 'dumbbell'], kind: 'weight_reps', category: 'lower', rest: 120, primary: 'γλουτοι', secondary: ['οπισθιοι'] },
  { name: 'One-Leg Hip Thrust', options: ['dumbbell'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'γλουτοι', secondary: ['οπισθιοι'] },
  { name: 'Side Lunge', options: ['barbell', 'dumbbell', 'kettlebell'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['προσαγωγοι', 'γλουτοι'] },
  { name: 'Bulgarian Split Squat', options: ['kettlebell', 'dumbbell'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Cable Hip Abduction', options: ['cable'], kind: 'weight_reps', category: 'lower', rest: 60, primary: 'γλουτοι', secondary: [] },
  { name: 'Cable Glute Kickback', options: ['cable'], kind: 'weight_reps', category: 'lower', rest: 60, primary: 'γλουτοι', secondary: ['οπισθιοι'] },
  { name: 'Step-Up', options: ['box', 'barbell', 'dumbbell', 'kettlebell'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Static Lunge', options: ['bodyweight', 'barbell', 'dumbbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Foot-Elevated Lunge', options: ['bodyweight', 'barbell', 'dumbbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'lower', rest: 90, primary: 'τετρακεφαλοι', secondary: ['γλουτοι'] },
  { name: 'Shoulder Press', options: ['barbell', 'dumbbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'upper', rest: 120, primary: 'ωμοι', secondary: ['τρικεφαλοι', 'τραπεζοειδεισ'], continues: 7 },
  { name: 'Lateral Raise', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'ωμοι', secondary: ['τραπεζοειδεισ'], continues: 14 },
  { name: 'Cable Lateral Raise', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'ωμοι', secondary: ['τραπεζοειδεισ'] },
  { name: 'Front Raise', options: ['dumbbell', 'barbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'ωμοι', secondary: [] },
  { name: 'Cable Front Raise', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'ωμοι', secondary: [] },
  { name: 'Upright Row', options: ['dumbbell', 'barbell', 'kettlebell', 'smith'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'ωμοι', secondary: ['τραπεζοειδεισ'] },
  { name: 'Cable Upright Row', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 90, primary: 'ωμοι', secondary: ['τραπεζοειδεισ'] },
  { name: 'Face Pull', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'ωμοι', secondary: ['τραπεζοειδεισ', 'πλατη'] },
  { name: 'Bicep Curl', options: ['barbell', 'dumbbell', 'kettlebell', 'smith', 'ez_bar'], kind: 'weight_reps', category: 'upper', rest: 75, primary: 'δικεφαλοι', secondary: [], continues: 12 },
  { name: 'Cable Bicep Curl', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Hammer Curl', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Cable Hammer Curl', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Incline Bench Curl', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Cable Incline Bench Curl', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Zottman Curl', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'Spider Curl', options: ['dumbbell', 'ez_bar', 'barbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'δικεφαλοι', secondary: [] },
  { name: 'One-Arm Dumbbell Extension', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Two-Arm Dumbbell Extension', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 75, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'French Press', options: ['ez_bar'], kind: 'weight_reps', category: 'upper', rest: 75, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Cable Triceps Kickback', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'One-Arm Triceps Kickback', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Two-Arm Triceps Kickback', options: ['dumbbell'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Close-Grip Bench Press', options: ['barbell', 'smith'], kind: 'weight_reps', category: 'upper', rest: 120, primary: 'τρικεφαλοι', secondary: ['στηθοσ', 'ωμοι'] },
  { name: 'Close-Grip Push-Up', options: ['bodyweight'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'τρικεφαλοι', secondary: ['στηθοσ', 'ωμοι'] },
  { name: 'Triceps Dip', options: ['box', 'equalizer'], kind: 'bodyweight', category: 'upper', rest: 90, primary: 'τρικεφαλοι', secondary: ['στηθοσ', 'ωμοι'] },
  { name: 'Rope Triceps Pushdown', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Cable Triceps Extension', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'One-Arm Cable Triceps Extension', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Cable Overhead Triceps Extension', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
  { name: 'Cable Bent-Over Triceps Extension', options: ['cable'], kind: 'weight_reps', category: 'upper', rest: 60, primary: 'τρικεφαλοι', secondary: [] },
]

/**
 * What 011 does to a gym, done to the demo: the list replaces the shared catalogue, a movement
 * that was already there keeps its id and so its history, and every block keeps the tool it was
 * done with.
 *
 * One difference. 011 retires everything the list leaves out; here a movement the demo's
 * athletes have trained stays, because the demo also has to show a treadmill's minutes and a
 * plank's seconds, and the gym's list has neither.
 */
export function withGymCatalogue(seed: SeedData): SeedData {
  const before = new Map(seed.exercises.map((e) => [e.id, e]))
  const trained = new Set(seed.blocks.map((b) => b.exerciseId))
  const stamp = seed.gym.createdAt

  const exercises: Exercise[] = []
  const links: ExerciseMuscle[] = []
  const listed = new Set<string>()
  GYM_CATALOGUE.forEach((row, index) => {
    const id = row.continues ? catalogueId(row.continues) : `ca7a3000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
    listed.add(id)
    exercises.push({
      id,
      gymId: seed.gym.id,
      nameEl: null,
      nameEn: row.name,
      category: row.category,
      equipment: row.options[0],
      equipmentOptions: [...row.options],
      defaultSetKind: row.kind,
      defaultRestS: row.rest,
      mergedIntoId: null,
      isArchived: false,
      createdAt: stamp,
      updatedAt: stamp,
      deletedAt: null,
      createdBy: null,
    })
    const link = (slug: string, role: ExerciseMuscle['role']): void => {
      links.push({
        exerciseId: id,
        muscleGroupId: muscleGroupIdOf(slug),
        gymId: seed.gym.id,
        role,
        createdAt: stamp,
        updatedAt: stamp,
        deletedAt: null,
        createdBy: null,
      })
    }
    link(row.primary, 'primary')
    for (const slug of row.secondary) link(slug, 'secondary')
  })

  const kept = seed.exercises.filter((e) => trained.has(e.id) && !listed.has(e.id))
  const keptIds = new Set(kept.map((e) => e.id))
  return {
    ...seed,
    exercises: [...exercises, ...kept],
    exerciseMuscles: [...links, ...seed.exerciseMuscles.filter((l) => keptIds.has(l.exerciseId))],
    blocks: seed.blocks.map((b) => ({ ...b, equipment: b.equipment ?? before.get(b.exerciseId)?.equipment ?? null })),
  }
}
