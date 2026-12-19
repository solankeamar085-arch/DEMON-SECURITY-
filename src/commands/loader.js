const fs = require('node:fs');
const path = require('node:path');
function loadCommands(baseDir = __dirname) {
  const commands = new Map();
  const dirs = fs.readdirSync(baseDir, { withFileTypes: true }).filter(x => x.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name));
  for (const dir of dirs) {
    const folder = path.join(baseDir, dir.name);
    for (const file of fs.readdirSync(folder).filter(x=>x.endsWith('.js')).sort()) {
      const command = require(path.join(folder, file));
      if (!command.name || typeof command.execute !== 'function') throw new Error('Invalid command: ' + dir.name + '/' + file);
      if (commands.has(command.name)) throw new Error('Duplicate command: ' + command.name);
      commands.set(command.name, { ...command, category: dir.name.toUpperCase() });
    }
  }
  return commands;
}
module.exports = { loadCommands };
