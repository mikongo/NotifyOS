/**
 * Sends each response to this Google Form into the Notify OS CRM.
 * Setup steps: docs/google-form/setup.md. The key goes in Project Settings > Script Properties, never in this file.
 *
 * Run by hand:  notifyOsSetUp, notifyOsSendEarlierResponses, notifyOsTurnOff.
 * Run by Google: notifyOsOnSubmit (each response), notifyOsRetry (every hour).
 */
var NOTIFY_OS_ADDRESS = 'https://notify-os.vercel.app/api/v1/webhooks/google-form';
var NOTIFY_OS_WAITING = 'NOTIFY_OS_WAITING_';

/** Checks the key, then switches the connection on. Safe to run again. It sends no response. */
function notifyOsSetUp() {
  var result = notifyOsPost_({ type: 'test' });
  if (!result.ok) throw new Error('Not connected. ' + result.reason);
  notifyOsRemoveTriggers_();
  ScriptApp.newTrigger('notifyOsOnSubmit').forForm(FormApp.getActiveForm()).onFormSubmit().create();
  ScriptApp.newTrigger('notifyOsRetry').timeBased().everyHours(1).create();
  console.log('Connected. New responses will now go to Notify OS.');
}

/** Sends every response the form already has. Notify OS ignores any it has seen, so this is safe to run twice. */
function notifyOsSendEarlierResponses() {
  var waiting = {};
  FormApp.getActiveForm().getResponses().forEach(function (response) {
    waiting[NOTIFY_OS_WAITING + response.getId()] = '1';
  });
  PropertiesService.getScriptProperties().setProperties(waiting);
  console.log(Object.keys(waiting).length + ' responses to send.');
  notifyOsRetry();
}

/** Stops sending. Responses stay in Google, and notifyOsSendEarlierResponses can send them later. */
function notifyOsTurnOff() {
  notifyOsRemoveTriggers_();
  console.log('Turned off.');
}

function notifyOsOnSubmit(e) {
  var properties = PropertiesService.getScriptProperties();
  var name = NOTIFY_OS_WAITING + e.response.getId();
  // Noted first, so a response is still sent later if this run is cut short.
  properties.setProperty(name, '1');
  for (var attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) Utilities.sleep(attempt * 5000);
    var result = notifyOsPost_(notifyOsMessage_(e.response));
    if (result.ok) {
      properties.deleteProperty(name);
      return;
    }
    if (!result.tryAgain) break;
  }
  // Google emails the script's owner about a failed run. The hourly retry sends the response.
  throw new Error('Not sent yet, will try again within the hour. ' + result.reason);
}

/** Sends whatever is waiting. Stops before Google's six-minute limit; the next hour carries on. */
function notifyOsRetry() {
  var properties = PropertiesService.getScriptProperties();
  var form = FormApp.getActiveForm();
  var started = Date.now();
  var sent = 0;
  var problem = null;
  var names = properties.getKeys().filter(function (name) { return name.indexOf(NOTIFY_OS_WAITING) === 0; });
  for (var i = 0; i < names.length && Date.now() - started < 4 * 60 * 1000; i++) {
    var response = null;
    try {
      response = form.getResponse(names[i].slice(NOTIFY_OS_WAITING.length));
    } catch (error) {
      problem = 'A response could not be read from the form: ' + error.message;
      continue;
    }
    // Deleted from the form since.
    if (!response) {
      properties.deleteProperty(names[i]);
      continue;
    }
    var result = notifyOsPost_(notifyOsMessage_(response));
    if (result.ok) {
      properties.deleteProperty(names[i]);
      sent++;
    } else {
      problem = result.reason;
      // Notify OS is off, busy or refusing the key, so the rest would fail too.
      if (result.stop) break;
    }
    // Stays under the limit of 120 a minute.
    Utilities.sleep(600);
  }
  console.log(sent + ' sent.');
  if (problem) throw new Error('Some responses are still waiting. ' + problem);
}

function notifyOsMessage_(response) {
  return {
    type: 'response',
    responseId: response.getId(),
    submittedAt: response.getTimestamp().toISOString(),
    answers: response.getItemResponses().slice(0, 100).map(function (entry) {
      var answer = entry.getResponse();
      return {
        itemId: String(entry.getItem().getId()),
        question: String(entry.getItem().getTitle()).slice(0, 500),
        answer: Array.isArray(answer) ? answer : String(answer === null ? '' : answer).slice(0, 10000)
      };
    })
  };
}

/** Signs the message with the key, so Notify OS knows it came from this form. */
function notifyOsPost_(message) {
  var secret = PropertiesService.getScriptProperties().getProperty('NOTIFY_OS_SECRET');
  if (!secret) return { ok: false, tryAgain: false, stop: true, reason: 'Add NOTIFY_OS_SECRET in Project Settings > Script Properties.' };
  var body = JSON.stringify(message);
  var signature = Utilities.computeHmacSha256Signature(body, secret.trim(), Utilities.Charset.UTF_8)
    .map(function (byte) { return ('0' + (byte & 255).toString(16)).slice(-2); }).join('');
  var code;
  try {
    code = UrlFetchApp.fetch(NOTIFY_OS_ADDRESS, {
      method: 'post', contentType: 'application/json', payload: body, headers: { 'X-Notify-Signature': signature },
      followRedirects: false, muteHttpExceptions: true
    }).getResponseCode();
  } catch (error) {
    return { ok: false, tryAgain: true, stop: true, reason: 'Notify OS could not be reached.' };
  }
  if (code === 200) return { ok: true };
  if (code === 401) return { ok: false, tryAgain: false, stop: true, reason: 'The key is wrong. Make a new one in Notify OS and paste it into NOTIFY_OS_SECRET.' };
  if (code === 503) return { ok: false, tryAgain: false, stop: true, reason: 'The Google Form connection is off in Notify OS (Admin > Integrations).' };
  if (code === 429 || code >= 500) return { ok: false, tryAgain: true, stop: true, reason: 'Notify OS is busy (code ' + code + ').' };
  return { ok: false, tryAgain: false, stop: false, reason: 'Notify OS refused a response (code ' + code + ').' };
}

/** Removes only this script's own triggers. Any other automation on the form is left alone. */
function notifyOsRemoveTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (['notifyOsOnSubmit', 'notifyOsRetry'].indexOf(trigger.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(trigger);
  });
}
