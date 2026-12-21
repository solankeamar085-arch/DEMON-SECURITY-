export function runStartupRecovery(client, tasks) {
  const pending = [];
  for (const task of tasks) {
    try {
      const result = task.run();
      if (result && typeof result.then === 'function') {
        pending.push(Promise.resolve(result).catch(error => {
          client.logger?.error('Startup recovery task failed', {
            task: task.name,
            error: error?.message || String(error)
          });
        }));
      }
    } catch (error) {
      client.logger?.error('Startup recovery task failed', {
        task: task.name,
        error: error?.message || String(error)
      });
    }
  }
  return Promise.all(pending);
}
