export class OutOfTime extends Error {}

export async function withinSeconds(work, seconds) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new OutOfTime(`no reading within ${seconds} s`)), seconds * 1000);
  });
  try {
    return await Promise.race([work(), limit]);
  } finally {
    clearTimeout(timer);
  }
}

export async function runInTime(jobs, { jobSeconds, totalSeconds, now, restart }) {
  const problems = [];
  const deadline = now() + totalSeconds * 1000;
  for (const { label, run } of jobs) {
    const secondsLeft = Math.ceil((deadline - now()) / 1000);
    if (secondsLeft <= 0) {
      problems.push({ label, reason: `not measured, the whole check had ${totalSeconds} s` });
      continue;
    }
    try {
      await withinSeconds(run, Math.min(jobSeconds, secondsLeft));
    } catch (error) {
      if (!(error instanceof OutOfTime)) throw error;
      problems.push({ label, reason: error.message });
      await restart();
    }
  }
  return problems;
}
