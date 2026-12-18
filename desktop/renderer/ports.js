// The ports screen: shown on first run, when a port is taken, and from the Ports menu item.
const form = document.getElementById('form')
const fieldsEl = document.getElementById('fields')
const noticeEl = document.getElementById('notice')
const formError = document.getElementById('form-error')
const startBtn = document.getElementById('start')
const cancelBtn = document.getElementById('cancel')
const resetBtn = document.getElementById('reset')

let info
const inputs = new Map()
const errorEls = new Map()
const statusEls = new Map()
const probeTimers = new Map()

function buildFields() {
  for (const field of info.fields) {
    const wrap = document.createElement('div')
    wrap.className = 'field'

    const label = document.createElement('label')
    label.htmlFor = `port-${field.key}`
    label.textContent = field.label

    const row = document.createElement('div')
    row.className = 'row'
    const input = document.createElement('input')
    input.id = `port-${field.key}`
    input.type = 'number'
    input.inputMode = 'numeric'
    input.min = String(info.min)
    input.max = String(info.max)
    input.value = String(info.ports[field.key])
    input.setAttribute('aria-describedby', `err-${field.key} meta-${field.key}`)
    const meta = document.createElement('span')
    meta.className = 'meta'
    meta.id = `meta-${field.key}`
    meta.textContent = `${field.env}, default ${info.defaults[field.key]}`
    row.append(input, meta)

    const error = document.createElement('p')
    error.className = 'error'
    error.id = `err-${field.key}`
    error.setAttribute('role', 'alert')

    if (field.isService) {
      const status = document.createElement('p')
      status.className = 'status'
      status.id = `status-${field.key}`
      status.setAttribute('aria-live', 'polite')
      input.setAttribute(
        'aria-describedby',
        `err-${field.key} meta-${field.key} status-${field.key}`,
      )
      wrap.append(label, row, status, error)
      statusEls.set(field.key, status)
      input.addEventListener('input', () => scheduleProbe(field.key))
    } else {
      wrap.append(label, row, error)
    }
    fieldsEl.append(wrap)
    inputs.set(field.key, input)
    errorEls.set(field.key, error)
  }
}

/** Says whether anything answers on a service's port, so a wrong number is visible before saving. */
async function probe(key) {
  const input = inputs.get(key)
  const status = statusEls.get(key)
  const text = input.value.trim()
  const port = text === '' ? Number.NaN : Number(text)
  const answering = await window.launcher.probe(port)
  if (input.value.trim() !== text) return // edited while waiting; a newer probe is on its way
  status.classList.toggle('status--ok', answering === true)
  if (answering === null) status.textContent = ''
  else if (answering) status.textContent = 'Something is answering on this port.'
  else status.textContent = 'Nothing is listening on this port yet.'
}

function scheduleProbe(key) {
  clearTimeout(probeTimers.get(key))
  probeTimers.set(
    key,
    setTimeout(() => probe(key), 300),
  )
}

function showErrors(errors) {
  for (const [key, input] of inputs) {
    const message = errors[key] ?? ''
    errorEls.get(key).textContent = message
    input.setAttribute('aria-invalid', message ? 'true' : 'false')
  }
}

function readPorts() {
  const ports = {}
  for (const [key, input] of inputs)
    ports[key] = input.value.trim() === '' ? NaN : Number(input.value)
  return ports
}

function setBusy(busy) {
  startBtn.disabled = busy
  resetBtn.disabled = busy
  startBtn.textContent = busy ? 'Starting…' : info.running ? 'Save and restart' : 'Save and start'
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  formError.textContent = ''
  showErrors({})
  setBusy(true)
  const result = await window.launcher.start(readPorts())
  if (result.ok) return // the main process closes this window
  setBusy(false)
  showErrors(result.errors ?? {})
  formError.textContent = result.message ?? ''
  const firstBad = Object.keys(result.errors ?? {})[0]
  if (firstBad) inputs.get(firstBad).focus()
})

resetBtn.addEventListener('click', () => {
  for (const [key, input] of inputs) input.value = String(info.defaults[key])
  for (const key of statusEls.keys()) scheduleProbe(key)
  showErrors({})
  formError.textContent = ''
})

cancelBtn.addEventListener('click', () => window.launcher.cancel())

async function init() {
  info = await window.launcher.load()
  buildFields()
  noticeEl.textContent = info.notice
  cancelBtn.textContent = info.running ? 'Cancel' : 'Quit'
  setBusy(false)
  for (const key of statusEls.keys()) probe(key)
  inputs.get(info.fields[0].key).focus()
}

init()
