var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toESMCache_node;
var __toESMCache_esm;
var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? __toESMCache_node ??= new WeakMap : __toESMCache_esm ??= new WeakMap;
    var cached = cache.get(mod);
    if (cached)
      return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  if (mod && typeof mod === "object" || typeof mod === "function") {
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true
        });
  }
  if (canCache)
    cache.set(mod, to);
  return to;
};
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// node_modules/xstate/dist/xstate-dev.development.cjs.js
var require_xstate_dev_development_cjs = __commonJS(function(exports) {
  Object.defineProperty(exports, "__esModule", { value: true });
  function getGlobal() {
    if (typeof globalThis !== "undefined") {
      return globalThis;
    }
    if (typeof self !== "undefined") {
      return self;
    }
    if (typeof window !== "undefined") {
      return window;
    }
    if (typeof global !== "undefined") {
      return global;
    }
    {
      console.warn("XState could not find a global object in this environment. Please let the maintainers know and raise an issue here: https://github.com/statelyai/xstate/issues");
    }
  }
  function getDevTools() {
    const w = getGlobal();
    if (w.__xstate__) {
      return w.__xstate__;
    }
    return;
  }
  function registerService(service) {
    if (typeof window === "undefined") {
      return;
    }
    const devTools = getDevTools();
    if (devTools) {
      devTools.register(service);
    }
  }
  var devToolsAdapter = (service) => {
    if (typeof window === "undefined") {
      return;
    }
    const devTools = getDevTools();
    if (devTools) {
      devTools.register(service);
    }
  };
  exports.devToolsAdapter = devToolsAdapter;
  exports.getGlobal = getGlobal;
  exports.registerService = registerService;
});

// node_modules/xstate/dist/raise-3e76cf12.development.cjs.js
var require_raise_3e76cf12_development_cjs = __commonJS(function(exports) {
  var dist_xstateDev = require_xstate_dev_development_cjs();

  class Mailbox {
    constructor(_process) {
      this._process = _process;
      this._active = false;
      this._current = null;
      this._last = null;
    }
    start() {
      this._active = true;
      this.flush();
    }
    clear() {
      if (this._current) {
        this._current.next = null;
        this._last = this._current;
      }
    }
    enqueue(event) {
      const enqueued = {
        value: event,
        next: null
      };
      if (this._current) {
        this._last.next = enqueued;
        this._last = enqueued;
        return;
      }
      this._current = enqueued;
      this._last = enqueued;
      if (this._active) {
        this.flush();
      }
    }
    flush() {
      while (this._current) {
        const consumed = this._current;
        this._process(consumed.value);
        this._current = consumed.next;
      }
      this._last = null;
    }
  }
  var STATE_DELIMITER = ".";
  var TARGETLESS_KEY = "";
  var NULL_EVENT = "";
  var STATE_IDENTIFIER = "#";
  var WILDCARD = "*";
  var XSTATE_INIT = "xstate.init";
  var XSTATE_ERROR = "xstate.error";
  var XSTATE_STOP = "xstate.stop";
  function createAfterEvent(delayRef, id) {
    return {
      type: `xstate.after.${delayRef}.${id}`
    };
  }
  function createDoneStateEvent(id, output) {
    return {
      type: `xstate.done.state.${id}`,
      output
    };
  }
  function createDoneActorEvent(invokeId, output) {
    return {
      type: `xstate.done.actor.${invokeId}`,
      output,
      actorId: invokeId
    };
  }
  function createErrorActorEvent(id, error) {
    return {
      type: `xstate.error.actor.${id}`,
      error,
      actorId: id
    };
  }
  function createInitEvent(input) {
    return {
      type: XSTATE_INIT,
      input
    };
  }
  function reportUnhandledError(err) {
    setTimeout(() => {
      throw err;
    });
  }
  var symbolObservable = (() => typeof Symbol === "function" && Symbol.observable || "@@observable")();
  function matchesState(parentStateId, childStateId) {
    const parentStateValue = toStateValue(parentStateId);
    const childStateValue = toStateValue(childStateId);
    if (typeof childStateValue === "string") {
      if (typeof parentStateValue === "string") {
        return childStateValue === parentStateValue;
      }
      return false;
    }
    if (typeof parentStateValue === "string") {
      return parentStateValue in childStateValue;
    }
    return Object.keys(parentStateValue).every((key) => {
      if (!(key in childStateValue)) {
        return false;
      }
      return matchesState(parentStateValue[key], childStateValue[key]);
    });
  }
  function toStatePath(stateId) {
    if (isArray(stateId)) {
      return stateId;
    }
    const result = [];
    let segment = "";
    for (let i = 0;i < stateId.length; i++) {
      const char = stateId.charCodeAt(i);
      switch (char) {
        case 92:
          segment += stateId[i + 1];
          i++;
          continue;
        case 46:
          result.push(segment);
          segment = "";
          continue;
      }
      segment += stateId[i];
    }
    result.push(segment);
    return result;
  }
  function toStateValue(stateValue) {
    if (isMachineSnapshot(stateValue)) {
      return stateValue.value;
    }
    if (typeof stateValue !== "string") {
      return stateValue;
    }
    const statePath = toStatePath(stateValue);
    return pathToStateValue(statePath);
  }
  function pathToStateValue(statePath) {
    if (statePath.length === 1) {
      return statePath[0];
    }
    const value = {};
    let marker = value;
    for (let i = 0;i < statePath.length - 1; i++) {
      if (i === statePath.length - 2) {
        marker[statePath[i]] = statePath[i + 1];
      } else {
        const previous = marker;
        marker = {};
        previous[statePath[i]] = marker;
      }
    }
    return value;
  }
  function mapValues(collection, iteratee) {
    const result = {};
    const collectionKeys = Object.keys(collection);
    for (let i = 0;i < collectionKeys.length; i++) {
      const key = collectionKeys[i];
      result[key] = iteratee(collection[key], key, collection, i);
    }
    return result;
  }
  function toArrayStrict(value) {
    if (isArray(value)) {
      return value;
    }
    return [value];
  }
  function toArray(value) {
    if (value === undefined) {
      return [];
    }
    return toArrayStrict(value);
  }
  function resolveOutput(mapper, context, event, self2) {
    if (typeof mapper === "function") {
      return mapper({
        context,
        event,
        self: self2
      });
    }
    if (!!mapper && typeof mapper === "object" && Object.values(mapper).some((val) => typeof val === "function")) {
      console.warn(`Dynamically mapping values to individual properties is deprecated. Use a single function that returns the mapped object instead.
Found object containing properties whose values are possibly mapping functions: ${Object.entries(mapper).filter(([, value]) => typeof value === "function").map(([key, value]) => `
 - ${key}: ${value.toString().replace(/\n\s*/g, "")}`).join("")}`);
    }
    return mapper;
  }
  function isArray(value) {
    return Array.isArray(value);
  }
  function isErrorActorEvent(event) {
    return event.type.startsWith("xstate.error.actor");
  }
  function toTransitionConfigArray(configLike) {
    return toArrayStrict(configLike).map((transitionLike) => {
      if (typeof transitionLike === "undefined" || typeof transitionLike === "string") {
        return {
          target: transitionLike
        };
      }
      return transitionLike;
    });
  }
  function normalizeTarget(target) {
    if (target === undefined || target === TARGETLESS_KEY) {
      return;
    }
    return toArray(target);
  }
  function toObserver(nextHandler, errorHandler, completionHandler) {
    const isObserver = typeof nextHandler === "object";
    const self2 = isObserver ? nextHandler : undefined;
    return {
      next: (isObserver ? nextHandler.next : nextHandler)?.bind(self2),
      error: (isObserver ? nextHandler.error : errorHandler)?.bind(self2),
      complete: (isObserver ? nextHandler.complete : completionHandler)?.bind(self2)
    };
  }
  function createInvokeId(stateNodeId, index) {
    return `${index}.${stateNodeId}`;
  }
  function resolveReferencedActor(machine, src) {
    const match = src.match(/^xstate\.invoke\.(\d+)\.(.*)/);
    if (!match) {
      return machine.implementations.actors[src];
    }
    const [, indexStr, nodeId] = match;
    const node = machine.getStateNodeById(nodeId);
    const invokeConfig = node.config.invoke;
    return (Array.isArray(invokeConfig) ? invokeConfig[indexStr] : invokeConfig).src;
  }
  function getAllOwnEventDescriptors(snapshot) {
    return [...new Set([...snapshot._nodes.flatMap((sn) => sn.ownEvents)])];
  }
  function matchesEventDescriptor(eventType, descriptor) {
    if (descriptor === eventType) {
      return true;
    }
    if (descriptor === WILDCARD) {
      return true;
    }
    if (!descriptor.endsWith(".*")) {
      return false;
    }
    if (/.*\*.+/.test(descriptor)) {
      console.warn(`Wildcards can only be the last token of an event descriptor (e.g., "event.*") or the entire event descriptor ("*"). Check the "${descriptor}" event.`);
    }
    const partialEventTokens = descriptor.split(".");
    const eventTokens = eventType.split(".");
    for (let tokenIndex = 0;tokenIndex < partialEventTokens.length; tokenIndex++) {
      const partialEventToken = partialEventTokens[tokenIndex];
      const eventToken = eventTokens[tokenIndex];
      if (partialEventToken === "*") {
        const isLastToken = tokenIndex === partialEventTokens.length - 1;
        if (!isLastToken) {
          console.warn(`Infix wildcards in transition events are not allowed. Check the "${descriptor}" transition.`);
        }
        return isLastToken;
      }
      if (partialEventToken !== eventToken) {
        return false;
      }
    }
    return true;
  }
  function createScheduledEventId(actorRef, id) {
    return `${actorRef.sessionId}.${id}`;
  }
  var idCounter = 0;
  function createSystem(rootActor, options) {
    const children = new Map;
    const keyedActors = new Map;
    const reverseKeyedActors = new WeakMap;
    const inspectionObservers = new Set;
    const timerMap = {};
    const {
      clock,
      logger
    } = options;
    const scheduler = {
      schedule: (source, target, event, delay, id = Math.random().toString(36).slice(2)) => {
        const scheduledEvent = {
          source,
          target,
          event,
          delay,
          id,
          startedAt: Date.now()
        };
        const scheduledEventId = createScheduledEventId(source, id);
        system._snapshot._scheduledEvents[scheduledEventId] = scheduledEvent;
        const timeout = clock.setTimeout(() => {
          delete timerMap[scheduledEventId];
          delete system._snapshot._scheduledEvents[scheduledEventId];
          system._relay(source, target, event);
        }, delay);
        timerMap[scheduledEventId] = timeout;
      },
      cancel: (source, id) => {
        const scheduledEventId = createScheduledEventId(source, id);
        const timeout = timerMap[scheduledEventId];
        delete timerMap[scheduledEventId];
        delete system._snapshot._scheduledEvents[scheduledEventId];
        if (timeout !== undefined) {
          clock.clearTimeout(timeout);
        }
      },
      cancelAll: (actorRef) => {
        for (const scheduledEventId in system._snapshot._scheduledEvents) {
          const scheduledEvent = system._snapshot._scheduledEvents[scheduledEventId];
          if (scheduledEvent.source === actorRef) {
            scheduler.cancel(actorRef, scheduledEvent.id);
          }
        }
      }
    };
    const sendInspectionEvent = (event) => {
      if (!inspectionObservers.size) {
        return;
      }
      const resolvedInspectionEvent = {
        ...event,
        rootId: rootActor.sessionId
      };
      inspectionObservers.forEach((observer) => observer.next?.(resolvedInspectionEvent));
    };
    const system = {
      _snapshot: {
        _scheduledEvents: (options?.snapshot && options.snapshot.scheduler) ?? {}
      },
      _bookId: () => `x:${idCounter++}`,
      _register: (sessionId, actorRef) => {
        children.set(sessionId, actorRef);
        return sessionId;
      },
      _unregister: (actorRef) => {
        children.delete(actorRef.sessionId);
        const systemId = reverseKeyedActors.get(actorRef);
        if (systemId !== undefined) {
          keyedActors.delete(systemId);
          reverseKeyedActors.delete(actorRef);
        }
      },
      get: (systemId) => {
        return keyedActors.get(systemId);
      },
      getAll: () => {
        return Object.fromEntries(keyedActors.entries());
      },
      _set: (systemId, actorRef) => {
        const existing = keyedActors.get(systemId);
        if (existing && existing !== actorRef) {
          throw new Error(`Actor with system ID '${systemId}' already exists.`);
        }
        keyedActors.set(systemId, actorRef);
        reverseKeyedActors.set(actorRef, systemId);
      },
      inspect: (observerOrFn) => {
        const observer = toObserver(observerOrFn);
        inspectionObservers.add(observer);
        return {
          unsubscribe() {
            inspectionObservers.delete(observer);
          }
        };
      },
      _sendInspectionEvent: sendInspectionEvent,
      _relay: (source, target, event) => {
        system._sendInspectionEvent({
          type: "@xstate.event",
          sourceRef: source,
          actorRef: target,
          event
        });
        target._send(event);
      },
      scheduler,
      getSnapshot: () => {
        return {
          _scheduledEvents: {
            ...system._snapshot._scheduledEvents
          }
        };
      },
      start: () => {
        const scheduledEvents = system._snapshot._scheduledEvents;
        system._snapshot._scheduledEvents = {};
        for (const scheduledId in scheduledEvents) {
          const {
            source,
            target,
            event,
            delay,
            id
          } = scheduledEvents[scheduledId];
          scheduler.schedule(source, target, event, delay, id);
        }
      },
      _clock: clock,
      _logger: logger
    };
    return system;
  }
  exports.executingCustomAction = false;
  var $$ACTOR_TYPE = 1;
  var ProcessingStatus = /* @__PURE__ */ function(ProcessingStatus) {
    ProcessingStatus[ProcessingStatus["NotStarted"] = 0] = "NotStarted";
    ProcessingStatus[ProcessingStatus["Running"] = 1] = "Running";
    ProcessingStatus[ProcessingStatus["Stopped"] = 2] = "Stopped";
    return ProcessingStatus;
  }({});
  var defaultOptions = {
    clock: {
      setTimeout: (fn, ms) => {
        return setTimeout(fn, ms);
      },
      clearTimeout: (id) => {
        return clearTimeout(id);
      }
    },
    logger: console.log.bind(console),
    devTools: false
  };

  class Actor {
    constructor(logic, options) {
      this.logic = logic;
      this._snapshot = undefined;
      this.clock = undefined;
      this.options = undefined;
      this.id = undefined;
      this.mailbox = new Mailbox(this._process.bind(this));
      this.observers = new Set;
      this.eventListeners = new Map;
      this.logger = undefined;
      this._processingStatus = ProcessingStatus.NotStarted;
      this._parent = undefined;
      this._syncSnapshot = undefined;
      this.ref = undefined;
      this._actorScope = undefined;
      this.systemId = undefined;
      this.sessionId = undefined;
      this.system = undefined;
      this._doneEvent = undefined;
      this.src = undefined;
      this._deferred = [];
      const resolvedOptions = {
        ...defaultOptions,
        ...options
      };
      const {
        clock,
        logger,
        parent,
        syncSnapshot,
        id,
        systemId,
        inspect
      } = resolvedOptions;
      this.system = parent ? parent.system : createSystem(this, {
        clock,
        logger
      });
      if (inspect && !parent) {
        this.system.inspect(toObserver(inspect));
      }
      this.sessionId = this.system._bookId();
      this.id = id ?? this.sessionId;
      this.logger = options?.logger ?? this.system._logger;
      this.clock = options?.clock ?? this.system._clock;
      this._parent = parent;
      this._syncSnapshot = syncSnapshot;
      this.options = resolvedOptions;
      this.src = resolvedOptions.src ?? logic;
      this.ref = this;
      this._actorScope = {
        self: this,
        id: this.id,
        sessionId: this.sessionId,
        logger: this.logger,
        defer: (fn) => {
          this._deferred.push(fn);
        },
        system: this.system,
        stopChild: (child) => {
          if (child._parent !== this) {
            throw new Error(`Cannot stop child actor ${child.id} of ${this.id} because it is not a child`);
          }
          child._stop();
        },
        emit: (emittedEvent) => {
          const listeners = this.eventListeners.get(emittedEvent.type);
          const wildcardListener = this.eventListeners.get("*");
          if (!listeners && !wildcardListener) {
            return;
          }
          const allListeners = [...listeners ? listeners.values() : [], ...wildcardListener ? wildcardListener.values() : []];
          for (const handler of allListeners) {
            try {
              handler(emittedEvent);
            } catch (err) {
              reportUnhandledError(err);
            }
          }
        },
        actionExecutor: (action) => {
          const exec = () => {
            this._actorScope.system._sendInspectionEvent({
              type: "@xstate.action",
              actorRef: this,
              action: {
                type: action.type,
                params: action.params
              }
            });
            if (!action.exec) {
              return;
            }
            const saveExecutingCustomAction = exports.executingCustomAction;
            try {
              exports.executingCustomAction = true;
              action.exec(action.info, action.params);
            } finally {
              exports.executingCustomAction = saveExecutingCustomAction;
            }
          };
          if (this._processingStatus === ProcessingStatus.Running) {
            exec();
          } else {
            this._deferred.push(exec);
          }
        }
      };
      this.send = this.send.bind(this);
      this.system._sendInspectionEvent({
        type: "@xstate.actor",
        actorRef: this
      });
      if (systemId) {
        this.systemId = systemId;
        this.system._set(systemId, this);
      }
      this._initState(options?.snapshot ?? options?.state);
      if (systemId && this._snapshot.status !== "active") {
        this.system._unregister(this);
      }
    }
    _initState(persistedState) {
      try {
        this._snapshot = persistedState ? this.logic.restoreSnapshot ? this.logic.restoreSnapshot(persistedState, this._actorScope) : persistedState : this.logic.getInitialSnapshot(this._actorScope, this.options?.input);
      } catch (err) {
        this._snapshot = {
          status: "error",
          output: undefined,
          error: err
        };
      }
    }
    update(snapshot, event) {
      this._snapshot = snapshot;
      let deferredFn;
      while (deferredFn = this._deferred.shift()) {
        try {
          deferredFn();
        } catch (err) {
          this._deferred.length = 0;
          this._snapshot = {
            ...snapshot,
            status: "error",
            error: err
          };
        }
      }
      switch (this._snapshot.status) {
        case "active":
          for (const observer of this.observers) {
            try {
              observer.next?.(snapshot);
            } catch (err) {
              reportUnhandledError(err);
            }
          }
          break;
        case "done":
          for (const observer of this.observers) {
            try {
              observer.next?.(snapshot);
            } catch (err) {
              reportUnhandledError(err);
            }
          }
          this._stopProcedure();
          this._complete();
          this._doneEvent = createDoneActorEvent(this.id, this._snapshot.output);
          if (this._parent) {
            this.system._relay(this, this._parent, this._doneEvent);
          }
          break;
        case "error":
          this._error(this._snapshot.error);
          break;
      }
      this.system._sendInspectionEvent({
        type: "@xstate.snapshot",
        actorRef: this,
        event,
        snapshot
      });
    }
    subscribe(nextListenerOrObserver, errorListener, completeListener) {
      const observer = toObserver(nextListenerOrObserver, errorListener, completeListener);
      if (this._processingStatus !== ProcessingStatus.Stopped) {
        this.observers.add(observer);
      } else {
        switch (this._snapshot.status) {
          case "done":
            try {
              observer.complete?.();
            } catch (err) {
              reportUnhandledError(err);
            }
            break;
          case "error": {
            const err = this._snapshot.error;
            if (!observer.error) {
              reportUnhandledError(err);
            } else {
              try {
                observer.error(err);
              } catch (err) {
                reportUnhandledError(err);
              }
            }
            break;
          }
        }
      }
      return {
        unsubscribe: () => {
          this.observers.delete(observer);
        }
      };
    }
    on(type, handler) {
      let listeners = this.eventListeners.get(type);
      if (!listeners) {
        listeners = new Set;
        this.eventListeners.set(type, listeners);
      }
      const wrappedHandler = handler.bind(undefined);
      listeners.add(wrappedHandler);
      return {
        unsubscribe: () => {
          listeners.delete(wrappedHandler);
        }
      };
    }
    select(selector, equalityFn = Object.is) {
      return {
        subscribe: (observerOrFn) => {
          const observer = toObserver(observerOrFn);
          const snapshot = this.getSnapshot();
          let previousSelected = selector(snapshot);
          return this.subscribe((snapshot) => {
            const nextSelected = selector(snapshot);
            if (!equalityFn(previousSelected, nextSelected)) {
              previousSelected = nextSelected;
              observer.next?.(nextSelected);
            }
          });
        },
        get: () => selector(this.getSnapshot())
      };
    }
    start() {
      if (this._processingStatus === ProcessingStatus.Running) {
        return this;
      }
      if (this._syncSnapshot) {
        this.subscribe({
          next: (snapshot) => {
            if (snapshot.status === "active") {
              this.system._relay(this, this._parent, {
                type: `xstate.snapshot.${this.id}`,
                snapshot
              });
            }
          },
          error: () => {}
        });
      }
      this.system._register(this.sessionId, this);
      if (this.systemId) {
        this.system._set(this.systemId, this);
      }
      this._processingStatus = ProcessingStatus.Running;
      const initEvent = createInitEvent(this.options.input);
      this.system._sendInspectionEvent({
        type: "@xstate.event",
        sourceRef: this._parent,
        actorRef: this,
        event: initEvent
      });
      const status = this._snapshot.status;
      switch (status) {
        case "done":
          this.update(this._snapshot, initEvent);
          return this;
        case "error":
          this._error(this._snapshot.error);
          return this;
      }
      if (!this._parent) {
        this.system.start();
      }
      if (this.logic.start) {
        try {
          this.logic.start(this._snapshot, this._actorScope);
        } catch (err) {
          this._snapshot = {
            ...this._snapshot,
            status: "error",
            error: err
          };
          this._error(err);
          return this;
        }
      }
      this.update(this._snapshot, initEvent);
      if (this.options.devTools) {
        this.attachDevTools();
      }
      this.mailbox.start();
      return this;
    }
    _process(event) {
      let nextState;
      let caughtError;
      try {
        nextState = this.logic.transition(this._snapshot, event, this._actorScope);
      } catch (err) {
        caughtError = {
          err
        };
      }
      if (caughtError) {
        const {
          err
        } = caughtError;
        this._snapshot = {
          ...this._snapshot,
          status: "error",
          error: err
        };
        this._error(err);
        return;
      }
      this.update(nextState, event);
      if (event.type === XSTATE_STOP) {
        this._stopProcedure();
        this._complete();
      }
    }
    _stop() {
      if (this._processingStatus === ProcessingStatus.Stopped) {
        return this;
      }
      this.mailbox.clear();
      if (this._processingStatus === ProcessingStatus.NotStarted) {
        this._processingStatus = ProcessingStatus.Stopped;
        return this;
      }
      this.mailbox.enqueue({
        type: XSTATE_STOP
      });
      return this;
    }
    stop() {
      if (this._parent) {
        throw new Error("A non-root actor cannot be stopped directly.");
      }
      return this._stop();
    }
    _complete() {
      for (const observer of this.observers) {
        try {
          observer.complete?.();
        } catch (err) {
          reportUnhandledError(err);
        }
      }
      this.observers.clear();
      this.eventListeners.clear();
    }
    _reportError(err) {
      if (!this.observers.size) {
        if (!this._parent) {
          reportUnhandledError(err);
        }
        this.eventListeners.clear();
        return;
      }
      let reportError = false;
      for (const observer of this.observers) {
        const errorListener = observer.error;
        reportError ||= !errorListener;
        try {
          errorListener?.(err);
        } catch (err2) {
          reportUnhandledError(err2);
        }
      }
      this.observers.clear();
      this.eventListeners.clear();
      if (reportError) {
        reportUnhandledError(err);
      }
    }
    _error(err) {
      this._stopProcedure();
      this._reportError(err);
      if (this._parent) {
        this.system._relay(this, this._parent, createErrorActorEvent(this.id, err));
      }
    }
    _stopProcedure() {
      if (this._processingStatus !== ProcessingStatus.Running) {
        return this;
      }
      this.system.scheduler.cancelAll(this);
      this.mailbox.clear();
      this.mailbox = new Mailbox(this._process.bind(this));
      this._processingStatus = ProcessingStatus.Stopped;
      this.system._unregister(this);
      return this;
    }
    _send(event) {
      if (this._processingStatus === ProcessingStatus.Stopped) {
        {
          let eventString;
          try {
            eventString = JSON.stringify(event);
          } catch {
            eventString = String(event);
          }
          console.warn(`Event "${event.type}" was sent to stopped actor "${this.id} (${this.sessionId})". This actor has already reached its final state, and will not transition.
Event: ${eventString}`);
        }
        return;
      }
      this.mailbox.enqueue(event);
    }
    send(event) {
      if (typeof event === "string") {
        throw new Error(`Only event objects may be sent to actors; use .send({ type: "${event}" }) instead`);
      }
      this.system._relay(undefined, this, event);
    }
    attachDevTools() {
      const {
        devTools
      } = this.options;
      if (devTools) {
        const resolvedDevToolsAdapter = typeof devTools === "function" ? devTools : dist_xstateDev.devToolsAdapter;
        resolvedDevToolsAdapter(this);
      }
    }
    toJSON() {
      return {
        xstate$$type: $$ACTOR_TYPE,
        id: this.id
      };
    }
    getPersistedSnapshot(options) {
      return this.logic.getPersistedSnapshot(this._snapshot, options);
    }
    [symbolObservable]() {
      return this;
    }
    getSnapshot() {
      if (!this._snapshot) {
        throw new Error(`Snapshot can't be read while the actor initializes itself`);
      }
      return this._snapshot;
    }
  }
  function createActor(logic, ...[options]) {
    return new Actor(logic, options);
  }
  var interpret = createActor;
  function resolveCancel(_, snapshot, actionArgs, actionParams, {
    sendId
  }) {
    const resolvedSendId = typeof sendId === "function" ? sendId(actionArgs, actionParams) : sendId;
    return [snapshot, {
      sendId: resolvedSendId
    }, undefined];
  }
  function executeCancel(actorScope, params) {
    actorScope.defer(() => {
      actorScope.system.scheduler.cancel(actorScope.self, params.sendId);
    });
  }
  function cancel(sendId) {
    function cancel(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    cancel.type = "xstate.cancel";
    cancel.sendId = sendId;
    cancel.resolve = resolveCancel;
    cancel.execute = executeCancel;
    return cancel;
  }
  function resolveSpawn(actorScope, snapshot, actionArgs, _actionParams, {
    id,
    systemId,
    src,
    input,
    syncSnapshot
  }) {
    const logic = typeof src === "string" ? resolveReferencedActor(snapshot.machine, src) : src;
    const resolvedId = typeof id === "function" ? id(actionArgs) : id;
    let actorRef;
    let resolvedInput = undefined;
    if (logic) {
      resolvedInput = typeof input === "function" ? input({
        context: snapshot.context,
        event: actionArgs.event,
        self: actorScope.self
      }) : input;
      actorRef = createActor(logic, {
        id: resolvedId,
        src,
        parent: actorScope.self,
        syncSnapshot,
        systemId,
        input: resolvedInput
      });
    }
    if (!actorRef) {
      console.warn(`Actor type '${src}' not found in machine '${actorScope.id}'.`);
    }
    return [cloneMachineSnapshot(snapshot, {
      children: {
        ...snapshot.children,
        [resolvedId]: actorRef
      }
    }), {
      id,
      systemId,
      actorRef,
      src,
      input: resolvedInput
    }, undefined];
  }
  function executeSpawn(actorScope, {
    actorRef
  }) {
    if (!actorRef) {
      return;
    }
    actorScope.defer(() => {
      if (actorRef._processingStatus === ProcessingStatus.Stopped) {
        return;
      }
      actorRef.start();
    });
  }
  function spawnChild(...[src, {
    id,
    systemId,
    input,
    syncSnapshot = false
  } = {}]) {
    function spawnChild(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    spawnChild.type = "xstate.spawnChild";
    spawnChild.id = id;
    spawnChild.systemId = systemId;
    spawnChild.src = src;
    spawnChild.input = input;
    spawnChild.syncSnapshot = syncSnapshot;
    spawnChild.resolve = resolveSpawn;
    spawnChild.execute = executeSpawn;
    return spawnChild;
  }
  function resolveStop(_, snapshot, args, actionParams, {
    actorRef
  }) {
    const actorRefOrString = typeof actorRef === "function" ? actorRef(args, actionParams) : actorRef;
    const resolvedActorRef = typeof actorRefOrString === "string" ? snapshot.children[actorRefOrString] : actorRefOrString;
    let children = snapshot.children;
    if (resolvedActorRef) {
      children = {
        ...children
      };
      delete children[resolvedActorRef.id];
    }
    return [cloneMachineSnapshot(snapshot, {
      children
    }), resolvedActorRef, undefined];
  }
  function unregisterRecursively(actorScope, actorRef) {
    const snapshot = actorRef.getSnapshot();
    if (snapshot && "children" in snapshot) {
      for (const child of Object.values(snapshot.children)) {
        unregisterRecursively(actorScope, child);
      }
    }
    actorScope.system._unregister(actorRef);
  }
  function executeStop(actorScope, actorRef) {
    if (!actorRef) {
      return;
    }
    unregisterRecursively(actorScope, actorRef);
    if (actorRef._processingStatus !== ProcessingStatus.Running) {
      actorScope.stopChild(actorRef);
      return;
    }
    actorScope.defer(() => {
      actorScope.stopChild(actorRef);
    });
  }
  function stopChild(actorRef) {
    function stop(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    stop.type = "xstate.stopChild";
    stop.actorRef = actorRef;
    stop.resolve = resolveStop;
    stop.execute = executeStop;
    return stop;
  }
  var stop = stopChild;
  function checkStateIn(snapshot, _, {
    stateValue
  }) {
    if (typeof stateValue === "string" && isStateId(stateValue)) {
      const target = snapshot.machine.getStateNodeById(stateValue);
      return snapshot._nodes.some((sn) => sn === target);
    }
    return snapshot.matches(stateValue);
  }
  function stateIn(stateValue) {
    function stateIn() {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    stateIn.check = checkStateIn;
    stateIn.stateValue = stateValue;
    return stateIn;
  }
  function checkNot(snapshot, {
    context,
    event
  }, {
    guards
  }) {
    return !evaluateGuard(guards[0], context, event, snapshot);
  }
  function not(guard) {
    function not(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    not.check = checkNot;
    not.guards = [guard];
    return not;
  }
  function checkAnd(snapshot, {
    context,
    event
  }, {
    guards
  }) {
    return guards.every((guard) => evaluateGuard(guard, context, event, snapshot));
  }
  function and(guards) {
    function and(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    and.check = checkAnd;
    and.guards = guards;
    return and;
  }
  function checkOr(snapshot, {
    context,
    event
  }, {
    guards
  }) {
    return guards.some((guard) => evaluateGuard(guard, context, event, snapshot));
  }
  function or(guards) {
    function or(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    or.check = checkOr;
    or.guards = guards;
    return or;
  }
  function evaluateGuard(guard, context, event, snapshot) {
    const {
      machine
    } = snapshot;
    const isInline = typeof guard === "function";
    const resolved = isInline ? guard : machine.implementations.guards[typeof guard === "string" ? guard : guard.type];
    if (!isInline && !resolved) {
      throw new Error(`Guard '${typeof guard === "string" ? guard : guard.type}' is not implemented.'.`);
    }
    if (typeof resolved !== "function") {
      return evaluateGuard(resolved, context, event, snapshot);
    }
    const guardArgs = {
      context,
      event
    };
    const guardParams = isInline || typeof guard === "string" ? undefined : ("params" in guard) ? typeof guard.params === "function" ? guard.params({
      context,
      event
    }) : guard.params : undefined;
    if (!("check" in resolved)) {
      return resolved(guardArgs, guardParams);
    }
    const builtinGuard = resolved;
    return builtinGuard.check(snapshot, guardArgs, resolved);
  }
  function isAtomicStateNode(stateNode) {
    return stateNode.type === "atomic" || stateNode.type === "final";
  }
  function getChildren(stateNode) {
    return Object.values(stateNode.states).filter((sn) => sn.type !== "history");
  }
  function getProperAncestors(stateNode, toStateNode) {
    const ancestors = [];
    if (toStateNode === stateNode) {
      return ancestors;
    }
    let m = stateNode.parent;
    while (m && m !== toStateNode) {
      ancestors.push(m);
      m = m.parent;
    }
    return ancestors;
  }
  function getAllStateNodes(stateNodes) {
    const nodeSet = new Set(stateNodes);
    const adjList = getAdjList(nodeSet);
    for (const s of nodeSet) {
      if (s.type === "compound" && (!adjList.get(s) || !adjList.get(s).length)) {
        getInitialStateNodesWithTheirAncestors(s).forEach((sn) => nodeSet.add(sn));
      } else {
        if (s.type === "parallel") {
          for (const child of getChildren(s)) {
            if (child.type === "history") {
              continue;
            }
            if (!nodeSet.has(child)) {
              const initialStates = getInitialStateNodesWithTheirAncestors(child);
              for (const initialStateNode of initialStates) {
                nodeSet.add(initialStateNode);
              }
            }
          }
        }
      }
    }
    for (const s of nodeSet) {
      let m = s.parent;
      while (m) {
        nodeSet.add(m);
        m = m.parent;
      }
    }
    return nodeSet;
  }
  function getValueFromAdj(baseNode, adjList) {
    const childStateNodes = adjList.get(baseNode);
    if (!childStateNodes) {
      return {};
    }
    if (baseNode.type === "compound") {
      const childStateNode = childStateNodes[0];
      if (childStateNode) {
        if (isAtomicStateNode(childStateNode)) {
          return childStateNode.key;
        }
      } else {
        return {};
      }
    }
    const stateValue = {};
    for (const childStateNode of childStateNodes) {
      stateValue[childStateNode.key] = getValueFromAdj(childStateNode, adjList);
    }
    return stateValue;
  }
  function getAdjList(stateNodes) {
    const adjList = new Map;
    for (const s of stateNodes) {
      if (!adjList.has(s)) {
        adjList.set(s, []);
      }
      if (s.parent) {
        if (!adjList.has(s.parent)) {
          adjList.set(s.parent, []);
        }
        adjList.get(s.parent).push(s);
      }
    }
    return adjList;
  }
  function getStateValue(rootNode, stateNodes) {
    const config = getAllStateNodes(stateNodes);
    return getValueFromAdj(rootNode, getAdjList(config));
  }
  function isInFinalState(stateNodeSet, stateNode) {
    if (stateNode.type === "compound") {
      return getChildren(stateNode).some((s) => s.type === "final" && stateNodeSet.has(s));
    }
    if (stateNode.type === "parallel") {
      return getChildren(stateNode).every((sn) => isInFinalState(stateNodeSet, sn));
    }
    return stateNode.type === "final";
  }
  var isStateId = (str) => str[0] === STATE_IDENTIFIER;
  function getCandidates(stateNode, receivedEventType) {
    const exactMatch = stateNode.transitions.get(receivedEventType);
    const wildcardCandidates = [...stateNode.transitions.keys()].filter((eventDescriptor) => eventDescriptor !== receivedEventType && matchesEventDescriptor(receivedEventType, eventDescriptor)).sort((a, b) => b.length - a.length).flatMap((key) => stateNode.transitions.get(key));
    return exactMatch ? [...exactMatch, ...wildcardCandidates] : wildcardCandidates;
  }
  function getDelayedTransitions(stateNode) {
    const afterConfig = stateNode.config.after;
    if (!afterConfig) {
      return [];
    }
    const mutateEntryExit = (delay) => {
      const afterEvent = createAfterEvent(delay, stateNode.id);
      const eventType = afterEvent.type;
      stateNode.entry.push(raise(afterEvent, {
        id: eventType,
        delay
      }));
      stateNode.exit.push(cancel(eventType));
      return eventType;
    };
    const delayedTransitions = Object.keys(afterConfig).flatMap((delay) => {
      const configTransition = afterConfig[delay];
      const resolvedTransition = typeof configTransition === "string" ? {
        target: configTransition
      } : configTransition;
      const resolvedDelay = Number.isNaN(+delay) ? delay : +delay;
      const eventType = mutateEntryExit(resolvedDelay);
      return toArray(resolvedTransition).map((transition) => ({
        ...transition,
        event: eventType,
        delay: resolvedDelay
      }));
    });
    return delayedTransitions.map((delayedTransition) => {
      const {
        delay
      } = delayedTransition;
      return {
        ...formatTransition(stateNode, delayedTransition.event, delayedTransition),
        delay
      };
    });
  }
  function formatTransition(stateNode, descriptor, transitionConfig) {
    const normalizedTarget = normalizeTarget(transitionConfig.target);
    const reenter = transitionConfig.reenter ?? false;
    const target = resolveTarget(stateNode, normalizedTarget);
    if (transitionConfig.cond) {
      throw new Error(`State "${stateNode.id}" has declared \`cond\` for one of its transitions. This property has been renamed to \`guard\`. Please update your code.`);
    }
    const transition = {
      ...transitionConfig,
      actions: toArray(transitionConfig.actions),
      guard: transitionConfig.guard,
      target,
      source: stateNode,
      reenter,
      eventType: descriptor,
      toJSON: () => ({
        ...transition,
        source: `#${stateNode.id}`,
        target: target ? target.map((t) => `#${t.id}`) : undefined
      })
    };
    return transition;
  }
  function formatTransitions(stateNode) {
    const transitions = new Map;
    if (stateNode.config.on) {
      for (const descriptor of Object.keys(stateNode.config.on)) {
        if (descriptor === NULL_EVENT) {
          throw new Error('Null events ("") cannot be specified as a transition key. Use `always: { ... }` instead.');
        }
        const transitionsConfig = stateNode.config.on[descriptor];
        transitions.set(descriptor, toTransitionConfigArray(transitionsConfig).map((t) => formatTransition(stateNode, descriptor, t)));
      }
    }
    if (stateNode.config.onDone) {
      const descriptor = `xstate.done.state.${stateNode.id}`;
      transitions.set(descriptor, toTransitionConfigArray(stateNode.config.onDone).map((t) => formatTransition(stateNode, descriptor, t)));
    }
    for (const invokeDef of stateNode.invoke) {
      if (invokeDef.onDone) {
        const descriptor = `xstate.done.actor.${invokeDef.id}`;
        transitions.set(descriptor, toTransitionConfigArray(invokeDef.onDone).map((t) => formatTransition(stateNode, descriptor, t)));
      }
      if (invokeDef.onError) {
        const descriptor = `xstate.error.actor.${invokeDef.id}`;
        transitions.set(descriptor, toTransitionConfigArray(invokeDef.onError).map((t) => formatTransition(stateNode, descriptor, t)));
      }
      if (invokeDef.onSnapshot) {
        const descriptor = `xstate.snapshot.${invokeDef.id}`;
        transitions.set(descriptor, toTransitionConfigArray(invokeDef.onSnapshot).map((t) => formatTransition(stateNode, descriptor, t)));
      }
    }
    for (const delayedTransition of stateNode.after) {
      let existing = transitions.get(delayedTransition.eventType);
      if (!existing) {
        existing = [];
        transitions.set(delayedTransition.eventType, existing);
      }
      existing.push(delayedTransition);
    }
    return transitions;
  }
  function formatRouteTransitions(rootStateNode) {
    const routeTransitions = [];
    const collectRoutes = (states) => {
      Object.values(states).forEach((sn) => {
        if (sn.config.route && sn.config.id) {
          const routeId = sn.config.id;
          const userGuard = sn.config.route.guard;
          const routeMatches = ({
            event
          }) => event.to === `#${routeId}`;
          const transition = {
            ...sn.config.route,
            guard: userGuard ? and([routeMatches, userGuard]) : routeMatches,
            target: `#${routeId}`
          };
          routeTransitions.push(formatTransition(rootStateNode, "xstate.route", transition));
        }
        if (sn.states) {
          collectRoutes(sn.states);
        }
      });
    };
    collectRoutes(rootStateNode.states);
    if (routeTransitions.length > 0) {
      rootStateNode.transitions.set("xstate.route", routeTransitions);
    }
  }
  function formatInitialTransition(stateNode, _target) {
    const resolvedTarget = typeof _target === "string" ? stateNode.states[_target] : _target ? stateNode.states[_target.target] : undefined;
    if (!resolvedTarget && _target) {
      throw new Error(`Initial state node "${_target}" not found on parent state node #${stateNode.id}`);
    }
    const transition = {
      source: stateNode,
      actions: !_target || typeof _target === "string" ? [] : toArray(_target.actions),
      eventType: null,
      reenter: false,
      target: resolvedTarget ? [resolvedTarget] : [],
      meta: typeof _target === "object" ? _target.meta : undefined,
      description: typeof _target === "object" ? _target.description : undefined,
      toJSON: () => ({
        ...transition,
        source: `#${stateNode.id}`,
        target: resolvedTarget ? [`#${resolvedTarget.id}`] : []
      })
    };
    return transition;
  }
  function resolveTarget(stateNode, targets) {
    if (targets === undefined) {
      return;
    }
    return targets.map((target) => {
      if (typeof target !== "string") {
        return target;
      }
      if (isStateId(target)) {
        return stateNode.machine.getStateNodeById(target);
      }
      const isInternalTarget = target[0] === STATE_DELIMITER;
      if (isInternalTarget && !stateNode.parent) {
        return getStateNodeByPath(stateNode, target.slice(1));
      }
      const resolvedTarget = isInternalTarget ? stateNode.key + target : target;
      if (stateNode.parent) {
        try {
          const targetStateNode = getStateNodeByPath(stateNode.parent, resolvedTarget);
          return targetStateNode;
        } catch (err) {
          throw new Error(`Invalid transition definition for state node '${stateNode.id}':
${err.message}`);
        }
      } else {
        throw new Error(`Invalid target: "${target}" is not a valid target from the root node. Did you mean ".${target}"?`);
      }
    });
  }
  function resolveHistoryDefaultTransition(stateNode) {
    const normalizedTarget = normalizeTarget(stateNode.config.target);
    if (!normalizedTarget) {
      if (stateNode.parent.type === "parallel") {
        return {
          target: [stateNode.parent]
        };
      }
      return stateNode.parent.initial;
    }
    return {
      target: normalizedTarget.map((t) => typeof t === "string" ? getStateNodeByPath(stateNode.parent, t) : t)
    };
  }
  function isHistoryNode(stateNode) {
    return stateNode.type === "history";
  }
  function getInitialStateNodesWithTheirAncestors(stateNode) {
    const states = getInitialStateNodes(stateNode);
    for (const initialState of states) {
      for (const ancestor of getProperAncestors(initialState, stateNode)) {
        states.add(ancestor);
      }
    }
    return states;
  }
  function getInitialStateNodes(stateNode) {
    const set = new Set;
    function iter(descStateNode) {
      if (set.has(descStateNode)) {
        return;
      }
      set.add(descStateNode);
      if (descStateNode.type === "compound") {
        iter(descStateNode.initial.target[0]);
      } else if (descStateNode.type === "parallel") {
        for (const child of getChildren(descStateNode)) {
          iter(child);
        }
      }
    }
    iter(stateNode);
    return set;
  }
  function getStateNode(stateNode, stateKey) {
    if (isStateId(stateKey)) {
      return stateNode.machine.getStateNodeById(stateKey);
    }
    if (!stateNode.states) {
      throw new Error(`Unable to retrieve child state '${stateKey}' from '${stateNode.id}'; no child states exist.`);
    }
    const result = stateNode.states[stateKey];
    if (!result) {
      throw new Error(`Child state '${stateKey}' does not exist on '${stateNode.id}'`);
    }
    return result;
  }
  function getStateNodeByPath(stateNode, statePath) {
    if (typeof statePath === "string" && isStateId(statePath)) {
      try {
        return stateNode.machine.getStateNodeById(statePath);
      } catch {}
    }
    const arrayStatePath = toStatePath(statePath).slice();
    let currentStateNode = stateNode;
    while (arrayStatePath.length) {
      const key = arrayStatePath.shift();
      if (!key.length) {
        break;
      }
      currentStateNode = getStateNode(currentStateNode, key);
    }
    return currentStateNode;
  }
  function getStateNodes(stateNode, stateValue) {
    if (typeof stateValue === "string") {
      const childStateNode = stateNode.states[stateValue];
      if (!childStateNode) {
        throw new Error(`State '${stateValue}' does not exist on '${stateNode.id}'`);
      }
      return [stateNode, childStateNode];
    }
    const childStateKeys = Object.keys(stateValue);
    const childStateNodes = childStateKeys.map((subStateKey) => getStateNode(stateNode, subStateKey)).filter(Boolean);
    return [stateNode.machine.root, stateNode].concat(childStateNodes, childStateKeys.reduce((allSubStateNodes, subStateKey) => {
      const subStateNode = getStateNode(stateNode, subStateKey);
      if (!subStateNode) {
        return allSubStateNodes;
      }
      const subStateNodes = getStateNodes(subStateNode, stateValue[subStateKey]);
      return allSubStateNodes.concat(subStateNodes);
    }, []));
  }
  function transitionAtomicNode(stateNode, stateValue, snapshot, event) {
    const childStateNode = getStateNode(stateNode, stateValue);
    const next = childStateNode.next(snapshot, event);
    if (!next || !next.length) {
      return stateNode.next(snapshot, event);
    }
    return next;
  }
  function transitionCompoundNode(stateNode, stateValue, snapshot, event) {
    const subStateKeys = Object.keys(stateValue);
    const childStateNode = getStateNode(stateNode, subStateKeys[0]);
    const next = transitionNode(childStateNode, stateValue[subStateKeys[0]], snapshot, event);
    if (!next || !next.length) {
      return stateNode.next(snapshot, event);
    }
    return next;
  }
  function transitionParallelNode(stateNode, stateValue, snapshot, event) {
    const allInnerTransitions = [];
    for (const subStateKey of Object.keys(stateValue)) {
      const subStateValue = stateValue[subStateKey];
      if (!subStateValue) {
        continue;
      }
      const subStateNode = getStateNode(stateNode, subStateKey);
      const innerTransitions = transitionNode(subStateNode, subStateValue, snapshot, event);
      if (innerTransitions) {
        allInnerTransitions.push(...innerTransitions);
      }
    }
    if (!allInnerTransitions.length) {
      return stateNode.next(snapshot, event);
    }
    return allInnerTransitions;
  }
  function transitionNode(stateNode, stateValue, snapshot, event) {
    if (typeof stateValue === "string") {
      return transitionAtomicNode(stateNode, stateValue, snapshot, event);
    }
    if (Object.keys(stateValue).length === 1) {
      return transitionCompoundNode(stateNode, stateValue, snapshot, event);
    }
    return transitionParallelNode(stateNode, stateValue, snapshot, event);
  }
  function getHistoryNodes(stateNode) {
    return Object.keys(stateNode.states).map((key) => stateNode.states[key]).filter((sn) => sn.type === "history");
  }
  function isDescendant(childStateNode, parentStateNode) {
    let marker = childStateNode;
    while (marker.parent && marker.parent !== parentStateNode) {
      marker = marker.parent;
    }
    return marker.parent === parentStateNode;
  }
  function hasIntersection(s1, s2) {
    const set1 = new Set(s1);
    const set2 = new Set(s2);
    for (const item of set1) {
      if (set2.has(item)) {
        return true;
      }
    }
    for (const item of set2) {
      if (set1.has(item)) {
        return true;
      }
    }
    return false;
  }
  function removeConflictingTransitions(enabledTransitions, stateNodeSet, historyValue) {
    const filteredTransitions = new Set;
    for (const t1 of enabledTransitions) {
      let t1Preempted = false;
      const transitionsToRemove = new Set;
      for (const t2 of filteredTransitions) {
        if (hasIntersection(computeExitSet([t1], stateNodeSet, historyValue), computeExitSet([t2], stateNodeSet, historyValue))) {
          if (isDescendant(t1.source, t2.source)) {
            transitionsToRemove.add(t2);
          } else {
            t1Preempted = true;
            break;
          }
        }
      }
      if (!t1Preempted) {
        for (const t3 of transitionsToRemove) {
          filteredTransitions.delete(t3);
        }
        filteredTransitions.add(t1);
      }
    }
    return Array.from(filteredTransitions);
  }
  function findLeastCommonAncestor(stateNodes) {
    const [head, ...tail] = stateNodes;
    for (const ancestor of getProperAncestors(head, undefined)) {
      if (tail.every((sn) => isDescendant(sn, ancestor))) {
        return ancestor;
      }
    }
  }
  function getEffectiveTargetStates(transition, historyValue) {
    if (!transition.target) {
      return [];
    }
    const targets = new Set;
    for (const targetNode of transition.target) {
      if (isHistoryNode(targetNode)) {
        if (historyValue[targetNode.id]) {
          for (const node of historyValue[targetNode.id]) {
            targets.add(node);
          }
        } else {
          for (const node of getEffectiveTargetStates(resolveHistoryDefaultTransition(targetNode), historyValue)) {
            targets.add(node);
          }
        }
      } else {
        targets.add(targetNode);
      }
    }
    return [...targets];
  }
  function getTransitionDomain(transition, historyValue) {
    const targetStates = getEffectiveTargetStates(transition, historyValue);
    if (!targetStates) {
      return;
    }
    if (!transition.reenter && targetStates.every((target) => target === transition.source || isDescendant(target, transition.source))) {
      return transition.source;
    }
    const lca = findLeastCommonAncestor(targetStates.concat(transition.source));
    if (lca) {
      return lca;
    }
    if (transition.reenter) {
      return;
    }
    return transition.source.machine.root;
  }
  function computeExitSet(transitions, stateNodeSet, historyValue) {
    const statesToExit = new Set;
    for (const t of transitions) {
      if (t.target?.length) {
        const domain = getTransitionDomain(t, historyValue);
        if (t.reenter && t.source === domain) {
          statesToExit.add(domain);
        }
        for (const stateNode of stateNodeSet) {
          if (isDescendant(stateNode, domain)) {
            statesToExit.add(stateNode);
          }
        }
      }
    }
    return [...statesToExit];
  }
  function areStateNodeCollectionsEqual(prevStateNodes, nextStateNodeSet) {
    if (prevStateNodes.length !== nextStateNodeSet.size) {
      return false;
    }
    for (const node of prevStateNodes) {
      if (!nextStateNodeSet.has(node)) {
        return false;
      }
    }
    return true;
  }
  function initialMicrostep(root, preInitialState, actorScope, initEvent, internalQueue) {
    return microstep([{
      target: [...getInitialStateNodes(root)],
      source: root,
      reenter: true,
      actions: [],
      eventType: null,
      toJSON: null
    }], preInitialState, actorScope, initEvent, true, internalQueue);
  }
  function microstep(transitions, currentSnapshot, actorScope, event, isInitial, internalQueue) {
    const actions = [];
    if (!transitions.length) {
      return [currentSnapshot, actions];
    }
    const originalExecutor = actorScope.actionExecutor;
    actorScope.actionExecutor = (action) => {
      actions.push(action);
      originalExecutor(action);
    };
    try {
      const mutStateNodeSet = new Set(currentSnapshot._nodes);
      let historyValue = currentSnapshot.historyValue;
      const filteredTransitions = removeConflictingTransitions(transitions, mutStateNodeSet, historyValue);
      let nextState = currentSnapshot;
      if (!isInitial) {
        [nextState, historyValue] = exitStates(nextState, event, actorScope, filteredTransitions, mutStateNodeSet, historyValue, internalQueue, actorScope.actionExecutor);
      }
      nextState = resolveActionsAndContext(nextState, event, actorScope, filteredTransitions.flatMap((t) => t.actions), internalQueue, undefined);
      nextState = enterStates(nextState, event, actorScope, filteredTransitions, mutStateNodeSet, internalQueue, historyValue, isInitial);
      const nextStateNodes = [...mutStateNodeSet];
      if (nextState.status === "done") {
        nextState = resolveActionsAndContext(nextState, event, actorScope, nextStateNodes.sort((a, b) => b.order - a.order).flatMap((state) => state.exit), internalQueue, undefined);
      }
      try {
        if (historyValue === currentSnapshot.historyValue && areStateNodeCollectionsEqual(currentSnapshot._nodes, mutStateNodeSet)) {
          return [nextState, actions];
        }
        return [cloneMachineSnapshot(nextState, {
          _nodes: nextStateNodes,
          historyValue
        }), actions];
      } catch (e) {
        throw e;
      }
    } finally {
      actorScope.actionExecutor = originalExecutor;
    }
  }
  function getMachineOutput(snapshot, event, actorScope, rootNode, rootCompletionNode) {
    if (rootNode.output === undefined) {
      return;
    }
    const doneStateEvent = createDoneStateEvent(rootCompletionNode.id, rootCompletionNode.output !== undefined && rootCompletionNode.parent ? resolveOutput(rootCompletionNode.output, snapshot.context, event, actorScope.self) : undefined);
    return resolveOutput(rootNode.output, snapshot.context, doneStateEvent, actorScope.self);
  }
  function enterStates(currentSnapshot, event, actorScope, filteredTransitions, mutStateNodeSet, internalQueue, historyValue, isInitial) {
    let nextSnapshot = currentSnapshot;
    const statesToEnter = new Set;
    const statesForDefaultEntry = new Set;
    computeEntrySet(filteredTransitions, historyValue, statesForDefaultEntry, statesToEnter);
    if (isInitial) {
      statesForDefaultEntry.add(currentSnapshot.machine.root);
    }
    const completedNodes = new Set;
    for (const stateNodeToEnter of [...statesToEnter].sort((a, b) => a.order - b.order)) {
      mutStateNodeSet.add(stateNodeToEnter);
      const actions = [];
      actions.push(...stateNodeToEnter.entry);
      for (const invokeDef of stateNodeToEnter.invoke) {
        actions.push(spawnChild(invokeDef.src, {
          ...invokeDef,
          syncSnapshot: !!invokeDef.onSnapshot
        }));
      }
      if (statesForDefaultEntry.has(stateNodeToEnter)) {
        const initialActions = stateNodeToEnter.initial.actions;
        actions.push(...initialActions);
      }
      nextSnapshot = resolveActionsAndContext(nextSnapshot, event, actorScope, actions, internalQueue, stateNodeToEnter.invoke.map((invokeDef) => invokeDef.id));
      if (stateNodeToEnter.type === "final") {
        const parent = stateNodeToEnter.parent;
        let ancestorMarker = parent?.type === "parallel" ? parent : parent?.parent;
        let rootCompletionNode = ancestorMarker || stateNodeToEnter;
        if (parent?.type === "compound") {
          internalQueue.push(createDoneStateEvent(parent.id, stateNodeToEnter.output !== undefined ? resolveOutput(stateNodeToEnter.output, nextSnapshot.context, event, actorScope.self) : undefined));
        }
        while (ancestorMarker?.type === "parallel" && !completedNodes.has(ancestorMarker) && isInFinalState(mutStateNodeSet, ancestorMarker)) {
          completedNodes.add(ancestorMarker);
          internalQueue.push(createDoneStateEvent(ancestorMarker.id));
          rootCompletionNode = ancestorMarker;
          ancestorMarker = ancestorMarker.parent;
        }
        if (ancestorMarker) {
          continue;
        }
        nextSnapshot = cloneMachineSnapshot(nextSnapshot, {
          status: "done",
          output: getMachineOutput(nextSnapshot, event, actorScope, nextSnapshot.machine.root, rootCompletionNode)
        });
      }
    }
    return nextSnapshot;
  }
  function computeEntrySet(transitions, historyValue, statesForDefaultEntry, statesToEnter) {
    for (const t of transitions) {
      const domain = getTransitionDomain(t, historyValue);
      for (const s of t.target || []) {
        if (!isHistoryNode(s) && (t.source !== s || t.source !== domain || t.reenter)) {
          statesToEnter.add(s);
          statesForDefaultEntry.add(s);
        }
        addDescendantStatesToEnter(s, historyValue, statesForDefaultEntry, statesToEnter);
      }
      const targetStates = getEffectiveTargetStates(t, historyValue);
      for (const s of targetStates) {
        const ancestors = getProperAncestors(s, domain);
        if (domain?.type === "parallel") {
          ancestors.push(domain);
        }
        addAncestorStatesToEnter(statesToEnter, historyValue, statesForDefaultEntry, ancestors, !t.source.parent && t.reenter ? undefined : domain);
      }
    }
  }
  function addDescendantStatesToEnter(stateNode, historyValue, statesForDefaultEntry, statesToEnter) {
    if (isHistoryNode(stateNode)) {
      if (historyValue[stateNode.id]) {
        const historyStateNodes = historyValue[stateNode.id];
        for (const s of historyStateNodes) {
          statesToEnter.add(s);
          addDescendantStatesToEnter(s, historyValue, statesForDefaultEntry, statesToEnter);
        }
        for (const s of historyStateNodes) {
          addProperAncestorStatesToEnter(s, stateNode.parent, statesToEnter, historyValue, statesForDefaultEntry);
        }
      } else {
        const historyDefaultTransition = resolveHistoryDefaultTransition(stateNode);
        for (const s of historyDefaultTransition.target) {
          statesToEnter.add(s);
          if (historyDefaultTransition === stateNode.parent?.initial) {
            statesForDefaultEntry.add(stateNode.parent);
          }
          addDescendantStatesToEnter(s, historyValue, statesForDefaultEntry, statesToEnter);
        }
        for (const s of historyDefaultTransition.target) {
          addProperAncestorStatesToEnter(s, stateNode.parent, statesToEnter, historyValue, statesForDefaultEntry);
        }
      }
    } else {
      if (stateNode.type === "compound") {
        const [initialState] = stateNode.initial.target;
        if (!isHistoryNode(initialState)) {
          statesToEnter.add(initialState);
          statesForDefaultEntry.add(initialState);
        }
        addDescendantStatesToEnter(initialState, historyValue, statesForDefaultEntry, statesToEnter);
        addProperAncestorStatesToEnter(initialState, stateNode, statesToEnter, historyValue, statesForDefaultEntry);
      } else {
        if (stateNode.type === "parallel") {
          for (const child of getChildren(stateNode).filter((sn) => !isHistoryNode(sn))) {
            if (![...statesToEnter].some((s) => isDescendant(s, child))) {
              if (!isHistoryNode(child)) {
                statesToEnter.add(child);
                statesForDefaultEntry.add(child);
              }
              addDescendantStatesToEnter(child, historyValue, statesForDefaultEntry, statesToEnter);
            }
          }
        }
      }
    }
  }
  function addAncestorStatesToEnter(statesToEnter, historyValue, statesForDefaultEntry, ancestors, reentrancyDomain) {
    for (const anc of ancestors) {
      if (!reentrancyDomain || isDescendant(anc, reentrancyDomain)) {
        statesToEnter.add(anc);
      }
      if (anc.type === "parallel") {
        for (const child of getChildren(anc).filter((sn) => !isHistoryNode(sn))) {
          if (![...statesToEnter].some((s) => isDescendant(s, child))) {
            statesToEnter.add(child);
            addDescendantStatesToEnter(child, historyValue, statesForDefaultEntry, statesToEnter);
          }
        }
      }
    }
  }
  function addProperAncestorStatesToEnter(stateNode, toStateNode, statesToEnter, historyValue, statesForDefaultEntry) {
    addAncestorStatesToEnter(statesToEnter, historyValue, statesForDefaultEntry, getProperAncestors(stateNode, toStateNode));
  }
  function exitStates(currentSnapshot, event, actorScope, transitions, mutStateNodeSet, historyValue, internalQueue, _actionExecutor) {
    let nextSnapshot = currentSnapshot;
    const statesToExit = computeExitSet(transitions, mutStateNodeSet, historyValue);
    statesToExit.sort((a, b) => b.order - a.order);
    let changedHistory;
    for (const exitStateNode of statesToExit) {
      for (const historyNode of getHistoryNodes(exitStateNode)) {
        let predicate;
        if (historyNode.history === "deep") {
          predicate = (sn) => isAtomicStateNode(sn) && isDescendant(sn, exitStateNode);
        } else {
          predicate = (sn) => {
            return sn.parent === exitStateNode;
          };
        }
        changedHistory ??= {
          ...historyValue
        };
        changedHistory[historyNode.id] = Array.from(mutStateNodeSet).filter(predicate);
      }
    }
    for (const s of statesToExit) {
      nextSnapshot = resolveActionsAndContext(nextSnapshot, event, actorScope, [...s.exit, ...s.invoke.map((def) => stopChild(def.id))], internalQueue, undefined);
      mutStateNodeSet.delete(s);
    }
    return [nextSnapshot, changedHistory || historyValue];
  }
  function getAction(machine, actionType) {
    return machine.implementations.actions[actionType];
  }
  function resolveAndExecuteActionsWithContext(currentSnapshot, event, actorScope, actions, extra, retries) {
    const {
      machine
    } = currentSnapshot;
    let intermediateSnapshot = currentSnapshot;
    for (const action of actions) {
      const isInline = typeof action === "function";
      const resolvedAction = isInline ? action : getAction(machine, typeof action === "string" ? action : action.type);
      const actionArgs = {
        context: intermediateSnapshot.context,
        event,
        self: actorScope.self,
        system: actorScope.system
      };
      const actionParams = isInline || typeof action === "string" ? undefined : ("params" in action) ? typeof action.params === "function" ? action.params({
        context: intermediateSnapshot.context,
        event
      }) : action.params : undefined;
      if (!resolvedAction || !("resolve" in resolvedAction)) {
        actorScope.actionExecutor({
          type: typeof action === "string" ? action : typeof action === "object" ? action.type : action.name || "(anonymous)",
          info: actionArgs,
          params: actionParams,
          exec: resolvedAction
        });
        continue;
      }
      const builtinAction = resolvedAction;
      const [nextState, params, actions] = builtinAction.resolve(actorScope, intermediateSnapshot, actionArgs, actionParams, resolvedAction, extra);
      intermediateSnapshot = nextState;
      if ("retryResolve" in builtinAction) {
        retries?.push([builtinAction, params]);
      }
      if ("execute" in builtinAction) {
        actorScope.actionExecutor({
          type: builtinAction.type,
          info: actionArgs,
          params,
          exec: builtinAction.execute.bind(null, actorScope, params)
        });
      }
      if (actions) {
        intermediateSnapshot = resolveAndExecuteActionsWithContext(intermediateSnapshot, event, actorScope, actions, extra, retries);
      }
    }
    return intermediateSnapshot;
  }
  function resolveActionsAndContext(currentSnapshot, event, actorScope, actions, internalQueue, deferredActorIds) {
    const retries = deferredActorIds ? [] : undefined;
    const nextState = resolveAndExecuteActionsWithContext(currentSnapshot, event, actorScope, actions, {
      internalQueue,
      deferredActorIds
    }, retries);
    retries?.forEach(([builtinAction, params]) => {
      builtinAction.retryResolve(actorScope, nextState, params);
    });
    return nextState;
  }
  function macrostep(snapshot, event, actorScope, internalQueue) {
    if (event.type === WILDCARD) {
      throw new Error(`An event cannot have the wildcard type ('${WILDCARD}')`);
    }
    let nextSnapshot = snapshot;
    const microsteps = [];
    function addMicrostep(step, event, transitions) {
      actorScope.system._sendInspectionEvent({
        type: "@xstate.microstep",
        actorRef: actorScope.self,
        event,
        snapshot: step[0],
        _transitions: transitions
      });
      microsteps.push(step);
    }
    if (event.type === XSTATE_STOP) {
      nextSnapshot = cloneMachineSnapshot(stopChildren(nextSnapshot, event, actorScope), {
        status: "stopped"
      });
      addMicrostep([nextSnapshot, []], event, []);
      return {
        snapshot: nextSnapshot,
        microsteps
      };
    }
    let nextEvent = event;
    if (nextEvent.type !== XSTATE_INIT) {
      const currentEvent = nextEvent;
      const isErr = isErrorActorEvent(currentEvent);
      const transitions = selectTransitions(currentEvent, nextSnapshot);
      if (isErr && !transitions.length) {
        nextSnapshot = cloneMachineSnapshot(stopChildren(nextSnapshot, currentEvent, actorScope), {
          status: "error",
          error: currentEvent.error
        });
        addMicrostep([nextSnapshot, []], currentEvent, []);
        return {
          snapshot: nextSnapshot,
          microsteps
        };
      }
      const step = microstep(transitions, snapshot, actorScope, nextEvent, false, internalQueue);
      nextSnapshot = step[0];
      addMicrostep(step, currentEvent, transitions);
    }
    let shouldSelectEventlessTransitions = true;
    const maxIterations = snapshot.machine.options?.maxIterations ?? Infinity;
    let iterationCount = 0;
    while (nextSnapshot.status === "active") {
      iterationCount++;
      if (iterationCount > maxIterations) {
        throw new Error(`Infinite loop detected: the machine has processed more than ${maxIterations} microsteps without reaching a stable state. This usually happens when there's a cycle of transitions (e.g., eventless transitions or raised events causing state A -> B -> C -> A).`);
      }
      let enabledTransitions = shouldSelectEventlessTransitions ? selectEventlessTransitions(nextSnapshot, nextEvent) : [];
      const previousState = enabledTransitions.length ? nextSnapshot : undefined;
      if (!enabledTransitions.length) {
        if (!internalQueue.length) {
          break;
        }
        nextEvent = internalQueue.shift();
        enabledTransitions = selectTransitions(nextEvent, nextSnapshot);
      }
      const step = microstep(enabledTransitions, nextSnapshot, actorScope, nextEvent, false, internalQueue);
      nextSnapshot = step[0];
      shouldSelectEventlessTransitions = nextSnapshot !== previousState;
      addMicrostep(step, nextEvent, enabledTransitions);
    }
    if (nextSnapshot.status !== "active") {
      stopChildren(nextSnapshot, nextEvent, actorScope);
    }
    return {
      snapshot: nextSnapshot,
      microsteps
    };
  }
  function stopChildren(nextState, event, actorScope) {
    return resolveActionsAndContext(nextState, event, actorScope, Object.values(nextState.children).map((child) => stopChild(child)), [], undefined);
  }
  function selectTransitions(event, nextState) {
    return nextState.machine.getTransitionData(nextState, event);
  }
  function selectEventlessTransitions(nextState, event) {
    const enabledTransitionSet = new Set;
    const atomicStates = nextState._nodes.filter(isAtomicStateNode);
    for (const stateNode of atomicStates) {
      loop:
        for (const s of [stateNode].concat(getProperAncestors(stateNode, undefined))) {
          if (!s.always) {
            continue;
          }
          for (const transition of s.always) {
            if (transition.guard === undefined || evaluateGuard(transition.guard, nextState.context, event, nextState)) {
              enabledTransitionSet.add(transition);
              break loop;
            }
          }
        }
    }
    return removeConflictingTransitions(Array.from(enabledTransitionSet), new Set(nextState._nodes), nextState.historyValue);
  }
  function resolveStateValue(rootNode, stateValue) {
    const allStateNodes = getAllStateNodes(getStateNodes(rootNode, stateValue));
    return getStateValue(rootNode, [...allStateNodes]);
  }
  function isMachineSnapshot(value) {
    return !!value && typeof value === "object" && "machine" in value && "value" in value;
  }
  var machineSnapshotMatches = function matches(testValue) {
    return matchesState(testValue, this.value);
  };
  var machineSnapshotHasTag = function hasTag(tag) {
    return this.tags.has(tag);
  };
  var machineSnapshotCan = function can(event) {
    if (!this.machine) {
      console.warn(`state.can(...) used outside of a machine-created State object; this will always return false.`);
    }
    const transitionData = this.machine.getTransitionData(this, event);
    return !!transitionData?.length && transitionData.some((t) => t.target !== undefined || t.actions.length);
  };
  var machineSnapshotToJSON = function toJSON() {
    const {
      _nodes: nodes,
      tags,
      machine,
      getMeta,
      toJSON,
      can,
      hasTag,
      matches,
      ...jsonValues
    } = this;
    return {
      ...jsonValues,
      tags: Array.from(tags)
    };
  };
  var machineSnapshotGetMeta = function getMeta() {
    return this._nodes.reduce((acc, stateNode) => {
      if (stateNode.meta !== undefined) {
        acc[stateNode.id] = stateNode.meta;
      }
      return acc;
    }, {});
  };
  function createMachineSnapshot(config, machine) {
    return {
      status: config.status,
      output: config.output,
      error: config.error,
      machine,
      context: config.context,
      _nodes: config._nodes,
      value: getStateValue(machine.root, config._nodes),
      tags: new Set(config._nodes.flatMap((sn) => sn.tags)),
      children: config.children,
      historyValue: config.historyValue || {},
      matches: machineSnapshotMatches,
      hasTag: machineSnapshotHasTag,
      can: machineSnapshotCan,
      getMeta: machineSnapshotGetMeta,
      toJSON: machineSnapshotToJSON
    };
  }
  function cloneMachineSnapshot(snapshot, config = {}) {
    return createMachineSnapshot({
      ...snapshot,
      ...config
    }, snapshot.machine);
  }
  function serializeHistoryValue(historyValue) {
    if (typeof historyValue !== "object" || historyValue === null) {
      return {};
    }
    const result = {};
    for (const key in historyValue) {
      const value = historyValue[key];
      if (Array.isArray(value)) {
        result[key] = value.map((item) => ({
          id: item.id
        }));
      }
    }
    return result;
  }
  function getPersistedSnapshot(snapshot, options) {
    const {
      _nodes: nodes,
      tags,
      machine,
      children,
      context,
      can,
      hasTag,
      matches,
      getMeta,
      toJSON,
      ...jsonValues
    } = snapshot;
    const childrenJson = {};
    for (const id in children) {
      const child = children[id];
      if (typeof child.src !== "string" && (!options || !("__unsafeAllowInlineActors" in options))) {
        throw new Error("An inline child actor cannot be persisted.");
      }
      childrenJson[id] = {
        snapshot: child.getPersistedSnapshot(options),
        src: child.src,
        systemId: child.systemId,
        syncSnapshot: child._syncSnapshot
      };
    }
    const persisted = {
      ...jsonValues,
      context: persistContext(context),
      children: childrenJson,
      historyValue: serializeHistoryValue(jsonValues.historyValue)
    };
    return persisted;
  }
  function persistContext(contextPart) {
    let copy;
    for (const key in contextPart) {
      const value = contextPart[key];
      if (value && typeof value === "object") {
        if ("sessionId" in value && "send" in value && "ref" in value) {
          copy ??= Array.isArray(contextPart) ? contextPart.slice() : {
            ...contextPart
          };
          copy[key] = {
            xstate$$type: $$ACTOR_TYPE,
            id: value.id
          };
        } else {
          const result = persistContext(value);
          if (result !== value) {
            copy ??= Array.isArray(contextPart) ? contextPart.slice() : {
              ...contextPart
            };
            copy[key] = result;
          }
        }
      }
    }
    return copy ?? contextPart;
  }
  function resolveRaise(_, snapshot, args, actionParams, {
    event: eventOrExpr,
    id,
    delay
  }, {
    internalQueue
  }) {
    const delaysMap = snapshot.machine.implementations.delays;
    if (typeof eventOrExpr === "string") {
      throw new Error(`Only event objects may be used with raise; use raise({ type: "${eventOrExpr}" }) instead`);
    }
    const resolvedEvent = typeof eventOrExpr === "function" ? eventOrExpr(args, actionParams) : eventOrExpr;
    let resolvedDelay;
    if (typeof delay === "string") {
      const configDelay = delaysMap && delaysMap[delay];
      resolvedDelay = typeof configDelay === "function" ? configDelay(args, actionParams) : configDelay;
    } else {
      resolvedDelay = typeof delay === "function" ? delay(args, actionParams) : delay;
    }
    if (typeof resolvedDelay !== "number") {
      internalQueue.push(resolvedEvent);
    }
    return [snapshot, {
      event: resolvedEvent,
      id,
      delay: resolvedDelay
    }, undefined];
  }
  function executeRaise(actorScope, params) {
    const {
      event,
      delay,
      id
    } = params;
    if (typeof delay === "number") {
      actorScope.defer(() => {
        const self2 = actorScope.self;
        actorScope.system.scheduler.schedule(self2, self2, event, delay, id);
      });
      return;
    }
  }
  function raise(eventOrExpr, options) {
    if (exports.executingCustomAction) {
      console.warn("Custom actions should not call `raise()` directly, as it is not imperative. See https://stately.ai/docs/actions#built-in-actions for more details.");
    }
    function raise(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    raise.type = "xstate.raise";
    raise.event = eventOrExpr;
    raise.id = options?.id;
    raise.delay = options?.delay;
    raise.resolve = resolveRaise;
    raise.execute = executeRaise;
    return raise;
  }
  exports.$$ACTOR_TYPE = $$ACTOR_TYPE;
  exports.Actor = Actor;
  exports.NULL_EVENT = NULL_EVENT;
  exports.ProcessingStatus = ProcessingStatus;
  exports.STATE_DELIMITER = STATE_DELIMITER;
  exports.XSTATE_ERROR = XSTATE_ERROR;
  exports.XSTATE_STOP = XSTATE_STOP;
  exports.and = and;
  exports.cancel = cancel;
  exports.cloneMachineSnapshot = cloneMachineSnapshot;
  exports.createActor = createActor;
  exports.createErrorActorEvent = createErrorActorEvent;
  exports.createInitEvent = createInitEvent;
  exports.createInvokeId = createInvokeId;
  exports.createMachineSnapshot = createMachineSnapshot;
  exports.createSystem = createSystem;
  exports.evaluateGuard = evaluateGuard;
  exports.formatInitialTransition = formatInitialTransition;
  exports.formatRouteTransitions = formatRouteTransitions;
  exports.formatTransition = formatTransition;
  exports.formatTransitions = formatTransitions;
  exports.getAllOwnEventDescriptors = getAllOwnEventDescriptors;
  exports.getAllStateNodes = getAllStateNodes;
  exports.getCandidates = getCandidates;
  exports.getDelayedTransitions = getDelayedTransitions;
  exports.getPersistedSnapshot = getPersistedSnapshot;
  exports.getProperAncestors = getProperAncestors;
  exports.getStateNodeByPath = getStateNodeByPath;
  exports.getStateNodes = getStateNodes;
  exports.initialMicrostep = initialMicrostep;
  exports.interpret = interpret;
  exports.isAtomicStateNode = isAtomicStateNode;
  exports.isInFinalState = isInFinalState;
  exports.isMachineSnapshot = isMachineSnapshot;
  exports.isStateId = isStateId;
  exports.macrostep = macrostep;
  exports.mapValues = mapValues;
  exports.matchesEventDescriptor = matchesEventDescriptor;
  exports.matchesState = matchesState;
  exports.not = not;
  exports.or = or;
  exports.pathToStateValue = pathToStateValue;
  exports.raise = raise;
  exports.resolveActionsAndContext = resolveActionsAndContext;
  exports.resolveReferencedActor = resolveReferencedActor;
  exports.resolveStateValue = resolveStateValue;
  exports.spawnChild = spawnChild;
  exports.stateIn = stateIn;
  exports.stop = stop;
  exports.stopChild = stopChild;
  exports.toArray = toArray;
  exports.toObserver = toObserver;
  exports.toStatePath = toStatePath;
  exports.toTransitionConfigArray = toTransitionConfigArray;
  exports.transitionNode = transitionNode;
});

// node_modules/xstate/dist/xstate-actors.development.cjs.js
var require_xstate_actors_development_cjs = __commonJS(function(exports) {
  Object.defineProperty(exports, "__esModule", { value: true });
  var dist_xstateGuards = require_raise_3e76cf12_development_cjs();
  require_xstate_dev_development_cjs();
  function fromTransition(transition, initialContext) {
    return {
      config: transition,
      transition: (snapshot, event, actorScope) => {
        return {
          ...snapshot,
          context: transition(snapshot.context, event, actorScope)
        };
      },
      getInitialSnapshot: (_, input) => {
        return {
          status: "active",
          output: undefined,
          error: undefined,
          context: typeof initialContext === "function" ? initialContext({
            input
          }) : initialContext
        };
      },
      getPersistedSnapshot: (snapshot) => snapshot,
      restoreSnapshot: (snapshot) => snapshot
    };
  }
  var instanceStates = /* @__PURE__ */ new WeakMap;
  function fromCallback(callback) {
    const logic = {
      config: callback,
      start: (state, actorScope) => {
        const {
          self: self2,
          system,
          emit
        } = actorScope;
        const callbackState = {
          receivers: undefined,
          dispose: undefined
        };
        instanceStates.set(self2, callbackState);
        callbackState.dispose = callback({
          input: state.input,
          system,
          self: self2,
          sendBack: (event) => {
            if (self2.getSnapshot().status === "stopped") {
              return;
            }
            if (self2._parent) {
              system._relay(self2, self2._parent, event);
            }
          },
          receive: (listener) => {
            callbackState.receivers ??= new Set;
            callbackState.receivers.add(listener);
          },
          emit
        });
      },
      transition: (state, event, actorScope) => {
        const callbackState = instanceStates.get(actorScope.self);
        if (event.type === dist_xstateGuards.XSTATE_STOP) {
          state = {
            ...state,
            status: "stopped",
            error: undefined
          };
          instanceStates.delete(actorScope.self);
          callbackState.receivers?.clear();
          callbackState.dispose?.();
          return state;
        }
        callbackState.receivers?.forEach((receiver) => receiver(event));
        return state;
      },
      getInitialSnapshot: (_, input) => {
        return {
          status: "active",
          output: undefined,
          error: undefined,
          input
        };
      },
      getPersistedSnapshot: (snapshot) => snapshot,
      restoreSnapshot: (snapshot) => snapshot
    };
    return logic;
  }
  var XSTATE_OBSERVABLE_NEXT = "xstate.observable.next";
  var XSTATE_OBSERVABLE_ERROR = "xstate.observable.error";
  var XSTATE_OBSERVABLE_COMPLETE = "xstate.observable.complete";
  function fromObservable(observableCreator) {
    const logic = {
      config: observableCreator,
      transition: (snapshot, event) => {
        if (snapshot.status !== "active") {
          return snapshot;
        }
        switch (event.type) {
          case XSTATE_OBSERVABLE_NEXT: {
            const newSnapshot = {
              ...snapshot,
              context: event.data
            };
            return newSnapshot;
          }
          case XSTATE_OBSERVABLE_ERROR:
            return {
              ...snapshot,
              status: "error",
              error: event.data,
              input: undefined,
              _subscription: undefined
            };
          case XSTATE_OBSERVABLE_COMPLETE:
            return {
              ...snapshot,
              status: "done",
              input: undefined,
              _subscription: undefined
            };
          case dist_xstateGuards.XSTATE_STOP:
            snapshot._subscription.unsubscribe();
            return {
              ...snapshot,
              status: "stopped",
              input: undefined,
              _subscription: undefined
            };
          default:
            return snapshot;
        }
      },
      getInitialSnapshot: (_, input) => {
        return {
          status: "active",
          output: undefined,
          error: undefined,
          context: undefined,
          input,
          _subscription: undefined
        };
      },
      start: (state, {
        self: self2,
        system,
        emit
      }) => {
        if (state.status === "done") {
          return;
        }
        state._subscription = observableCreator({
          input: state.input,
          system,
          self: self2,
          emit
        }).subscribe({
          next: (value) => {
            system._relay(self2, self2, {
              type: XSTATE_OBSERVABLE_NEXT,
              data: value
            });
          },
          error: (err) => {
            system._relay(self2, self2, {
              type: XSTATE_OBSERVABLE_ERROR,
              data: err
            });
          },
          complete: () => {
            system._relay(self2, self2, {
              type: XSTATE_OBSERVABLE_COMPLETE
            });
          }
        });
      },
      getPersistedSnapshot: ({
        _subscription,
        ...state
      }) => state,
      restoreSnapshot: (state) => ({
        ...state,
        _subscription: undefined
      })
    };
    return logic;
  }
  function fromEventObservable(lazyObservable) {
    const logic = {
      config: lazyObservable,
      transition: (state, event) => {
        if (state.status !== "active") {
          return state;
        }
        switch (event.type) {
          case XSTATE_OBSERVABLE_ERROR:
            return {
              ...state,
              status: "error",
              error: event.data,
              input: undefined,
              _subscription: undefined
            };
          case XSTATE_OBSERVABLE_COMPLETE:
            return {
              ...state,
              status: "done",
              input: undefined,
              _subscription: undefined
            };
          case dist_xstateGuards.XSTATE_STOP:
            state._subscription.unsubscribe();
            return {
              ...state,
              status: "stopped",
              input: undefined,
              _subscription: undefined
            };
          default:
            return state;
        }
      },
      getInitialSnapshot: (_, input) => {
        return {
          status: "active",
          output: undefined,
          error: undefined,
          context: undefined,
          input,
          _subscription: undefined
        };
      },
      start: (state, {
        self: self2,
        system,
        emit
      }) => {
        if (state.status === "done") {
          return;
        }
        state._subscription = lazyObservable({
          input: state.input,
          system,
          self: self2,
          emit
        }).subscribe({
          next: (value) => {
            if (self2._parent) {
              system._relay(self2, self2._parent, value);
            }
          },
          error: (err) => {
            system._relay(self2, self2, {
              type: XSTATE_OBSERVABLE_ERROR,
              data: err
            });
          },
          complete: () => {
            system._relay(self2, self2, {
              type: XSTATE_OBSERVABLE_COMPLETE
            });
          }
        });
      },
      getPersistedSnapshot: ({
        _subscription,
        ...snapshot
      }) => snapshot,
      restoreSnapshot: (snapshot) => ({
        ...snapshot,
        _subscription: undefined
      })
    };
    return logic;
  }
  var XSTATE_PROMISE_RESOLVE = "xstate.promise.resolve";
  var XSTATE_PROMISE_REJECT = "xstate.promise.reject";
  var controllerMap = new WeakMap;
  function fromPromise(promiseCreator) {
    const logic = {
      config: promiseCreator,
      transition: (state, event, scope) => {
        if (state.status !== "active") {
          return state;
        }
        switch (event.type) {
          case XSTATE_PROMISE_RESOLVE: {
            const resolvedValue = event.data;
            return {
              ...state,
              status: "done",
              output: resolvedValue,
              input: undefined
            };
          }
          case XSTATE_PROMISE_REJECT:
            return {
              ...state,
              status: "error",
              error: event.data,
              input: undefined
            };
          case dist_xstateGuards.XSTATE_STOP: {
            controllerMap.get(scope.self)?.abort();
            controllerMap.delete(scope.self);
            return {
              ...state,
              status: "stopped",
              input: undefined
            };
          }
          default:
            return state;
        }
      },
      start: (state, {
        self: self2,
        system,
        emit
      }) => {
        if (state.status !== "active") {
          return;
        }
        const controller = new AbortController;
        controllerMap.set(self2, controller);
        const resolvedPromise = Promise.resolve(promiseCreator({
          input: state.input,
          system,
          self: self2,
          signal: controller.signal,
          emit
        }));
        resolvedPromise.then((response) => {
          if (self2.getSnapshot().status !== "active") {
            return;
          }
          controllerMap.delete(self2);
          system._relay(self2, self2, {
            type: XSTATE_PROMISE_RESOLVE,
            data: response
          });
        }, (errorData) => {
          if (self2.getSnapshot().status !== "active") {
            return;
          }
          controllerMap.delete(self2);
          system._relay(self2, self2, {
            type: XSTATE_PROMISE_REJECT,
            data: errorData
          });
        });
      },
      getInitialSnapshot: (_, input) => {
        return {
          status: "active",
          output: undefined,
          error: undefined,
          input
        };
      },
      getPersistedSnapshot: (snapshot) => snapshot,
      restoreSnapshot: (snapshot) => snapshot
    };
    return logic;
  }
  var emptyLogic = fromTransition((_) => {
    return;
  }, undefined);
  function createEmptyActor() {
    return dist_xstateGuards.createActor(emptyLogic);
  }
  exports.createEmptyActor = createEmptyActor;
  exports.fromCallback = fromCallback;
  exports.fromEventObservable = fromEventObservable;
  exports.fromObservable = fromObservable;
  exports.fromPromise = fromPromise;
  exports.fromTransition = fromTransition;
});

// node_modules/xstate/dist/assign-6e49963c.development.cjs.js
var require_assign_6e49963c_development_cjs = __commonJS(function(exports) {
  var dist_xstateGuards = require_raise_3e76cf12_development_cjs();
  function createSpawner(actorScope, {
    machine,
    context
  }, event, spawnedChildren) {
    const spawn = (src, options) => {
      if (typeof src === "string") {
        const logic = dist_xstateGuards.resolveReferencedActor(machine, src);
        if (!logic) {
          throw new Error(`Actor logic '${src}' not implemented in machine '${machine.id}'`);
        }
        const actorRef = dist_xstateGuards.createActor(logic, {
          id: options?.id,
          parent: actorScope.self,
          syncSnapshot: options?.syncSnapshot,
          input: typeof options?.input === "function" ? options.input({
            context,
            event,
            self: actorScope.self
          }) : options?.input,
          src,
          systemId: options?.systemId
        });
        spawnedChildren[actorRef.id] = actorRef;
        return actorRef;
      } else {
        const actorRef = dist_xstateGuards.createActor(src, {
          id: options?.id,
          parent: actorScope.self,
          syncSnapshot: options?.syncSnapshot,
          input: options?.input,
          src,
          systemId: options?.systemId
        });
        return actorRef;
      }
    };
    return (src, options) => {
      const actorRef = spawn(src, options);
      spawnedChildren[actorRef.id] = actorRef;
      actorScope.defer(() => {
        if (actorRef._processingStatus === dist_xstateGuards.ProcessingStatus.Stopped) {
          return;
        }
        actorRef.start();
      });
      return actorRef;
    };
  }
  function resolveAssign(actorScope, snapshot, actionArgs, actionParams, {
    assignment
  }) {
    if (!snapshot.context) {
      throw new Error("Cannot assign to undefined `context`. Ensure that `context` is defined in the machine config.");
    }
    const spawnedChildren = {};
    const assignArgs = {
      context: snapshot.context,
      event: actionArgs.event,
      spawn: createSpawner(actorScope, snapshot, actionArgs.event, spawnedChildren),
      self: actorScope.self,
      system: actorScope.system
    };
    let partialUpdate = {};
    if (typeof assignment === "function") {
      partialUpdate = assignment(assignArgs, actionParams);
    } else {
      for (const key of Object.keys(assignment)) {
        const propAssignment = assignment[key];
        partialUpdate[key] = typeof propAssignment === "function" ? propAssignment(assignArgs, actionParams) : propAssignment;
      }
    }
    const updatedContext = Object.assign({}, snapshot.context, partialUpdate);
    return [dist_xstateGuards.cloneMachineSnapshot(snapshot, {
      context: updatedContext,
      children: Object.keys(spawnedChildren).length ? {
        ...snapshot.children,
        ...spawnedChildren
      } : snapshot.children
    }), undefined, undefined];
  }
  function assign(assignment) {
    if (dist_xstateGuards.executingCustomAction) {
      console.warn("Custom actions should not call `assign()` directly, as it is not imperative. See https://stately.ai/docs/actions#built-in-actions for more details.");
    }
    function assign(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    assign.type = "xstate.assign";
    assign.assignment = assignment;
    assign.resolve = resolveAssign;
    return assign;
  }
  exports.assign = assign;
});

// node_modules/xstate/dist/StateMachine-a3dfb12d.development.cjs.js
var require_StateMachine_a3dfb12d_development_cjs = __commonJS(function(exports) {
  var dist_xstateGuards = require_raise_3e76cf12_development_cjs();
  var assign = require_assign_6e49963c_development_cjs();
  var cache = new WeakMap;
  function memo(object, key, fn) {
    let memoizedData = cache.get(object);
    if (!memoizedData) {
      memoizedData = {
        [key]: fn()
      };
      cache.set(object, memoizedData);
    } else if (!(key in memoizedData)) {
      memoizedData[key] = fn();
    }
    return memoizedData[key];
  }
  var EMPTY_OBJECT = {};
  var toSerializableAction = (action) => {
    if (typeof action === "string") {
      return {
        type: action
      };
    }
    if (typeof action === "function") {
      if ("resolve" in action) {
        return {
          type: action.type
        };
      }
      return {
        type: action.name
      };
    }
    return action;
  };

  class StateNode {
    constructor(config, options) {
      this.config = config;
      this.key = undefined;
      this.id = undefined;
      this.type = undefined;
      this.path = undefined;
      this.states = undefined;
      this.history = undefined;
      this.entry = undefined;
      this.exit = undefined;
      this.parent = undefined;
      this.machine = undefined;
      this.meta = undefined;
      this.output = undefined;
      this.order = -1;
      this.description = undefined;
      this.tags = [];
      this.transitions = undefined;
      this.always = undefined;
      this.parent = options._parent;
      this.key = options._key;
      this.machine = options._machine;
      this.path = this.parent ? this.parent.path.concat(this.key) : [];
      this.id = this.config.id || [this.machine.id, ...this.path].join(dist_xstateGuards.STATE_DELIMITER);
      this.type = this.config.type || (this.config.states && Object.keys(this.config.states).length ? "compound" : this.config.history ? "history" : "atomic");
      this.description = this.config.description;
      this.order = this.machine.idMap.size;
      this.machine.idMap.set(this.id, this);
      this.states = this.config.states ? dist_xstateGuards.mapValues(this.config.states, (stateConfig, key) => {
        const stateNode = new StateNode(stateConfig, {
          _parent: this,
          _key: key,
          _machine: this.machine
        });
        return stateNode;
      }) : EMPTY_OBJECT;
      if (this.type === "compound" && !this.config.initial) {
        throw new Error(`No initial state specified for compound state node "#${this.id}". Try adding { initial: "${Object.keys(this.states)[0]}" } to the state config.`);
      }
      this.history = this.config.history === true ? "shallow" : this.config.history || false;
      this.entry = dist_xstateGuards.toArray(this.config.entry).slice();
      this.exit = dist_xstateGuards.toArray(this.config.exit).slice();
      this.meta = this.config.meta;
      this.output = this.type === "final" || !this.parent ? this.config.output : undefined;
      this.tags = dist_xstateGuards.toArray(config.tags).slice();
    }
    _initialize() {
      this.transitions = dist_xstateGuards.formatTransitions(this);
      if (this.config.always) {
        this.always = dist_xstateGuards.toTransitionConfigArray(this.config.always).map((t) => dist_xstateGuards.formatTransition(this, dist_xstateGuards.NULL_EVENT, t));
      }
      Object.keys(this.states).forEach((key) => {
        this.states[key]._initialize();
      });
    }
    get definition() {
      return {
        id: this.id,
        key: this.key,
        version: this.machine.version,
        type: this.type,
        initial: this.initial ? {
          target: this.initial.target,
          source: this,
          actions: this.initial.actions.map(toSerializableAction),
          eventType: null,
          reenter: false,
          meta: this.initial.meta,
          description: this.initial.description,
          toJSON: () => ({
            target: this.initial.target.map((t) => `#${t.id}`),
            source: `#${this.id}`,
            actions: this.initial.actions.map(toSerializableAction),
            eventType: null,
            meta: this.initial.meta,
            description: this.initial.description
          })
        } : undefined,
        history: this.history,
        states: dist_xstateGuards.mapValues(this.states, (state) => state.definition),
        on: this.on,
        transitions: [...this.transitions.values()].flat().map((t) => ({
          ...t,
          actions: t.actions.map(toSerializableAction)
        })),
        entry: this.entry.map(toSerializableAction),
        exit: this.exit.map(toSerializableAction),
        meta: this.meta,
        order: this.order || -1,
        output: this.output,
        invoke: this.invoke,
        description: this.description,
        tags: this.tags
      };
    }
    toJSON() {
      return this.definition;
    }
    get invoke() {
      return memo(this, "invoke", () => dist_xstateGuards.toArray(this.config.invoke).map((invokeConfig, i) => {
        const {
          src,
          systemId
        } = invokeConfig;
        const resolvedId = invokeConfig.id ?? dist_xstateGuards.createInvokeId(this.id, i);
        const sourceName = typeof src === "string" ? src : `xstate.invoke.${dist_xstateGuards.createInvokeId(this.id, i)}`;
        return {
          ...invokeConfig,
          src: sourceName,
          id: resolvedId,
          systemId,
          toJSON() {
            const {
              onDone,
              onError,
              ...invokeDefValues
            } = invokeConfig;
            return {
              ...invokeDefValues,
              type: "xstate.invoke",
              src: sourceName,
              id: resolvedId
            };
          }
        };
      }));
    }
    get on() {
      return memo(this, "on", () => {
        const transitions = this.transitions;
        return [...transitions].flatMap(([descriptor, t]) => t.map((t) => [descriptor, t])).reduce((map, [descriptor, transition]) => {
          map[descriptor] = map[descriptor] || [];
          map[descriptor].push(transition);
          return map;
        }, {});
      });
    }
    get after() {
      return memo(this, "delayedTransitions", () => dist_xstateGuards.getDelayedTransitions(this));
    }
    get initial() {
      return memo(this, "initial", () => dist_xstateGuards.formatInitialTransition(this, this.config.initial));
    }
    next(snapshot, event) {
      const eventType = event.type;
      const actions = [];
      let selectedTransition;
      const candidates = memo(this, `candidates-${eventType}`, () => dist_xstateGuards.getCandidates(this, eventType));
      for (const candidate of candidates) {
        const {
          guard
        } = candidate;
        const resolvedContext = snapshot.context;
        let guardPassed = false;
        try {
          guardPassed = !guard || dist_xstateGuards.evaluateGuard(guard, resolvedContext, event, snapshot);
        } catch (err) {
          const guardType = typeof guard === "string" ? guard : typeof guard === "object" ? guard.type : undefined;
          throw new Error(`Unable to evaluate guard ${guardType ? `'${guardType}' ` : ""}in transition for event '${eventType}' in state node '${this.id}':
${err.message}`);
        }
        if (guardPassed) {
          actions.push(...candidate.actions);
          selectedTransition = candidate;
          break;
        }
      }
      return selectedTransition ? [selectedTransition] : undefined;
    }
    get events() {
      return memo(this, "events", () => {
        const {
          states
        } = this;
        const events = new Set(this.ownEvents);
        if (states) {
          for (const stateId of Object.keys(states)) {
            const state = states[stateId];
            if (state.states) {
              for (const event of state.events) {
                events.add(`${event}`);
              }
            }
          }
        }
        return Array.from(events);
      });
    }
    get ownEvents() {
      const keys = Object.keys(Object.fromEntries(this.transitions));
      const events = new Set(keys.filter((descriptor) => {
        return this.transitions.get(descriptor).some((transition) => !(!transition.target && !transition.actions.length && !transition.reenter));
      }));
      return Array.from(events);
    }
  }
  var STATE_IDENTIFIER = "#";

  class StateMachine {
    constructor(config, implementations) {
      this.config = config;
      this.version = undefined;
      this.schemas = undefined;
      this.implementations = undefined;
      this.options = undefined;
      this.__xstatenode = true;
      this.idMap = new Map;
      this.root = undefined;
      this.id = undefined;
      this.states = undefined;
      this.events = undefined;
      this.id = config.id || "(machine)";
      this.implementations = {
        actors: implementations?.actors ?? {},
        actions: implementations?.actions ?? {},
        delays: implementations?.delays ?? {},
        guards: implementations?.guards ?? {}
      };
      this.version = this.config.version;
      this.schemas = this.config.schemas;
      this.options = {
        maxIterations: Infinity,
        ...this.config.options
      };
      this.transition = this.transition.bind(this);
      this.getInitialSnapshot = this.getInitialSnapshot.bind(this);
      this.getPersistedSnapshot = this.getPersistedSnapshot.bind(this);
      this.restoreSnapshot = this.restoreSnapshot.bind(this);
      this.start = this.start.bind(this);
      this.root = new StateNode(config, {
        _key: this.id,
        _machine: this
      });
      this.root._initialize();
      dist_xstateGuards.formatRouteTransitions(this.root);
      this.states = this.root.states;
      this.events = this.root.events;
      if (!("output" in this.root) && Object.values(this.states).some((state) => state.type === "final" && ("output" in state))) {
        console.warn("Missing `machine.output` declaration (top-level final state with output detected)");
      }
    }
    provide(implementations) {
      const {
        actions,
        guards,
        actors,
        delays
      } = this.implementations;
      return new StateMachine(this.config, {
        actions: {
          ...actions,
          ...implementations.actions
        },
        guards: {
          ...guards,
          ...implementations.guards
        },
        actors: {
          ...actors,
          ...implementations.actors
        },
        delays: {
          ...delays,
          ...implementations.delays
        }
      });
    }
    resolveState(config) {
      const resolvedStateValue = dist_xstateGuards.resolveStateValue(this.root, config.value);
      const nodeSet = dist_xstateGuards.getAllStateNodes(dist_xstateGuards.getStateNodes(this.root, resolvedStateValue));
      return dist_xstateGuards.createMachineSnapshot({
        _nodes: [...nodeSet],
        context: config.context || {},
        children: {},
        status: dist_xstateGuards.isInFinalState(nodeSet, this.root) ? "done" : config.status || "active",
        output: config.output,
        error: config.error,
        historyValue: config.historyValue
      }, this);
    }
    transition(snapshot, event, actorScope) {
      return dist_xstateGuards.macrostep(snapshot, event, actorScope, []).snapshot;
    }
    microstep(snapshot, event, actorScope) {
      return dist_xstateGuards.macrostep(snapshot, event, actorScope, []).microsteps.map(([s]) => s);
    }
    getTransitionData(snapshot, event) {
      return dist_xstateGuards.transitionNode(this.root, snapshot.value, snapshot, event) || [];
    }
    _getPreInitialState(actorScope, initEvent, internalQueue) {
      const {
        context
      } = this.config;
      const preInitial = dist_xstateGuards.createMachineSnapshot({
        context: typeof context !== "function" && context ? context : {},
        _nodes: [this.root],
        children: {},
        status: "active"
      }, this);
      if (typeof context === "function") {
        const assignment = ({
          spawn,
          event,
          self: self2
        }) => context({
          spawn,
          input: event.input,
          self: self2
        });
        return dist_xstateGuards.resolveActionsAndContext(preInitial, initEvent, actorScope, [assign.assign(assignment)], internalQueue, undefined);
      }
      return preInitial;
    }
    getInitialSnapshot(actorScope, input) {
      const initEvent = dist_xstateGuards.createInitEvent(input);
      const internalQueue = [];
      let snapshot = dist_xstateGuards.createMachineSnapshot({
        context: typeof this.config.context !== "function" && this.config.context ? this.config.context : {},
        _nodes: [this.root],
        children: {},
        status: "active"
      }, this);
      try {
        snapshot = this._getPreInitialState(actorScope, initEvent, internalQueue);
        const [nextState] = dist_xstateGuards.initialMicrostep(this.root, snapshot, actorScope, initEvent, internalQueue);
        const {
          snapshot: macroState
        } = dist_xstateGuards.macrostep(nextState, initEvent, actorScope, internalQueue);
        return macroState;
      } catch (error) {
        return dist_xstateGuards.cloneMachineSnapshot(snapshot, {
          status: "error",
          error
        });
      }
    }
    start(snapshot) {
      Object.values(snapshot.children).forEach((child) => {
        if (child.getSnapshot().status === "active") {
          child.start();
        }
      });
    }
    getStateNodeById(stateId) {
      const fullPath = dist_xstateGuards.toStatePath(stateId);
      const relativePath = fullPath.slice(1);
      const resolvedStateId = dist_xstateGuards.isStateId(fullPath[0]) ? fullPath[0].slice(STATE_IDENTIFIER.length) : fullPath[0];
      const stateNode = this.idMap.get(resolvedStateId);
      if (!stateNode) {
        throw new Error(`Child state node '#${resolvedStateId}' does not exist on machine '${this.id}'`);
      }
      return dist_xstateGuards.getStateNodeByPath(stateNode, relativePath);
    }
    get definition() {
      return this.root.definition;
    }
    toJSON() {
      return this.definition;
    }
    getPersistedSnapshot(snapshot, options) {
      return dist_xstateGuards.getPersistedSnapshot(snapshot, options);
    }
    restoreSnapshot(snapshot, _actorScope) {
      const children = {};
      const snapshotChildren = snapshot.children;
      Object.keys(snapshotChildren).forEach((actorId) => {
        const actorData = snapshotChildren[actorId];
        const childState = actorData.snapshot;
        const src = actorData.src;
        const logic = typeof src === "string" ? dist_xstateGuards.resolveReferencedActor(this, src) : src;
        if (!logic) {
          return;
        }
        const actorRef = dist_xstateGuards.createActor(logic, {
          id: actorId,
          parent: _actorScope.self,
          syncSnapshot: actorData.syncSnapshot,
          snapshot: childState,
          src,
          systemId: actorData.systemId
        });
        children[actorId] = actorRef;
      });
      function resolveHistoryReferencedState(root, referenced) {
        if (referenced instanceof StateNode) {
          return referenced;
        }
        try {
          return root.machine.getStateNodeById(referenced.id);
        } catch {
          {
            console.warn(`Could not resolve StateNode for id: ${referenced.id}`);
          }
        }
      }
      function reviveHistoryValue(root, historyValue) {
        if (!historyValue || typeof historyValue !== "object") {
          return {};
        }
        const revived = {};
        for (const key in historyValue) {
          const arr = historyValue[key];
          for (const item of arr) {
            const resolved = resolveHistoryReferencedState(root, item);
            if (!resolved) {
              continue;
            }
            revived[key] ??= [];
            revived[key].push(resolved);
          }
        }
        return revived;
      }
      const revivedHistoryValue = reviveHistoryValue(this.root, snapshot.historyValue);
      const restoredSnapshot = dist_xstateGuards.createMachineSnapshot({
        ...snapshot,
        children,
        _nodes: Array.from(dist_xstateGuards.getAllStateNodes(dist_xstateGuards.getStateNodes(this.root, snapshot.value))),
        historyValue: revivedHistoryValue
      }, this);
      const seen = new Set;
      function reviveContext(contextPart, children) {
        if (seen.has(contextPart)) {
          return;
        }
        seen.add(contextPart);
        for (const key in contextPart) {
          const value = contextPart[key];
          if (value && typeof value === "object") {
            if ("xstate$$type" in value && value.xstate$$type === dist_xstateGuards.$$ACTOR_TYPE) {
              contextPart[key] = children[value.id];
              continue;
            }
            reviveContext(value, children);
          }
        }
      }
      reviveContext(restoredSnapshot.context, children);
      return restoredSnapshot;
    }
  }
  exports.StateMachine = StateMachine;
  exports.StateNode = StateNode;
});

// node_modules/xstate/dist/log-ef4ad2a1.development.cjs.js
var require_log_ef4ad2a1_development_cjs = __commonJS(function(exports) {
  var dist_xstateGuards = require_raise_3e76cf12_development_cjs();
  var assign = require_assign_6e49963c_development_cjs();
  function resolveEmit(_, snapshot, args, actionParams, {
    event: eventOrExpr
  }) {
    const resolvedEvent = typeof eventOrExpr === "function" ? eventOrExpr(args, actionParams) : eventOrExpr;
    return [snapshot, {
      event: resolvedEvent
    }, undefined];
  }
  function executeEmit(actorScope, {
    event
  }) {
    actorScope.defer(() => actorScope.emit(event));
  }
  function emit(eventOrExpr) {
    if (dist_xstateGuards.executingCustomAction) {
      console.warn("Custom actions should not call `emit()` directly, as it is not imperative. See https://stately.ai/docs/actions#built-in-actions for more details.");
    }
    function emit(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    emit.type = "xstate.emit";
    emit.event = eventOrExpr;
    emit.resolve = resolveEmit;
    emit.execute = executeEmit;
    return emit;
  }
  var SpecialTargets = /* @__PURE__ */ function(SpecialTargets) {
    SpecialTargets["Parent"] = "#_parent";
    SpecialTargets["Internal"] = "#_internal";
    return SpecialTargets;
  }({});
  function resolveSendTo(actorScope, snapshot, args, actionParams, {
    to,
    event: eventOrExpr,
    id,
    delay
  }, extra) {
    const delaysMap = snapshot.machine.implementations.delays;
    if (typeof eventOrExpr === "string") {
      throw new Error(`Only event objects may be used with sendTo; use sendTo({ type: "${eventOrExpr}" }) instead`);
    }
    const resolvedEvent = typeof eventOrExpr === "function" ? eventOrExpr(args, actionParams) : eventOrExpr;
    let resolvedDelay;
    if (typeof delay === "string") {
      const configDelay = delaysMap && delaysMap[delay];
      resolvedDelay = typeof configDelay === "function" ? configDelay(args, actionParams) : configDelay;
    } else {
      resolvedDelay = typeof delay === "function" ? delay(args, actionParams) : delay;
    }
    const resolvedTarget = typeof to === "function" ? to(args, actionParams) : to;
    let targetActorRef;
    if (typeof resolvedTarget === "string") {
      if (resolvedTarget === SpecialTargets.Parent) {
        targetActorRef = actorScope.self._parent;
      } else if (resolvedTarget === SpecialTargets.Internal) {
        targetActorRef = actorScope.self;
      } else if (resolvedTarget.startsWith("#_")) {
        targetActorRef = snapshot.children[resolvedTarget.slice(2)];
      } else {
        targetActorRef = extra.deferredActorIds?.includes(resolvedTarget) ? resolvedTarget : snapshot.children[resolvedTarget];
      }
      if (!targetActorRef) {
        throw new Error(`Unable to send event to actor '${resolvedTarget}' from machine '${snapshot.machine.id}'.`);
      }
    } else {
      targetActorRef = resolvedTarget || actorScope.self;
    }
    return [snapshot, {
      to: targetActorRef,
      targetId: typeof resolvedTarget === "string" ? resolvedTarget : undefined,
      event: resolvedEvent,
      id,
      delay: resolvedDelay
    }, undefined];
  }
  function retryResolveSendTo(_, snapshot, params) {
    if (typeof params.to === "string") {
      params.to = snapshot.children[params.to];
    }
  }
  function executeSendTo(actorScope, params) {
    actorScope.defer(() => {
      const {
        to,
        event,
        delay,
        id
      } = params;
      if (typeof delay === "number") {
        actorScope.system.scheduler.schedule(actorScope.self, to, event, delay, id);
        return;
      }
      actorScope.system._relay(actorScope.self, to, event.type === dist_xstateGuards.XSTATE_ERROR ? dist_xstateGuards.createErrorActorEvent(actorScope.self.id, event.data) : event);
    });
  }
  function sendTo(to, eventOrExpr, options) {
    if (dist_xstateGuards.executingCustomAction) {
      console.warn("Custom actions should not call `sendTo()` directly, as it is not imperative. See https://stately.ai/docs/actions#built-in-actions for more details.");
    }
    function sendTo(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    sendTo.type = "xstate.sendTo";
    sendTo.to = to;
    sendTo.event = eventOrExpr;
    sendTo.id = options?.id;
    sendTo.delay = options?.delay;
    sendTo.resolve = resolveSendTo;
    sendTo.retryResolve = retryResolveSendTo;
    sendTo.execute = executeSendTo;
    return sendTo;
  }
  function sendParent(event, options) {
    return sendTo(SpecialTargets.Parent, event, options);
  }
  function forwardTo(target, options) {
    if (!target || typeof target === "function") {
      const originalTarget = target;
      target = (...args) => {
        const resolvedTarget = typeof originalTarget === "function" ? originalTarget(...args) : originalTarget;
        if (!resolvedTarget) {
          throw new Error(`Attempted to forward event to undefined actor. This risks an infinite loop in the sender.`);
        }
        return resolvedTarget;
      };
    }
    return sendTo(target, ({
      event
    }) => event, options);
  }
  function resolveEnqueueActions(actorScope, snapshot, args, actionParams, {
    collect
  }) {
    const actions = [];
    const enqueue = function enqueue(action) {
      actions.push(action);
    };
    enqueue.assign = (...args) => {
      actions.push(assign.assign(...args));
    };
    enqueue.cancel = (...args) => {
      actions.push(dist_xstateGuards.cancel(...args));
    };
    enqueue.raise = (...args) => {
      actions.push(dist_xstateGuards.raise(...args));
    };
    enqueue.sendTo = (...args) => {
      actions.push(sendTo(...args));
    };
    enqueue.sendParent = (...args) => {
      actions.push(sendParent(...args));
    };
    enqueue.spawnChild = (...args) => {
      actions.push(dist_xstateGuards.spawnChild(...args));
    };
    enqueue.stopChild = (...args) => {
      actions.push(dist_xstateGuards.stopChild(...args));
    };
    enqueue.emit = (...args) => {
      actions.push(emit(...args));
    };
    collect({
      context: args.context,
      event: args.event,
      enqueue,
      check: (guard) => dist_xstateGuards.evaluateGuard(guard, snapshot.context, args.event, snapshot),
      self: actorScope.self,
      system: actorScope.system
    }, actionParams);
    return [snapshot, undefined, actions];
  }
  function enqueueActions(collect) {
    function enqueueActions(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    enqueueActions.type = "xstate.enqueueActions";
    enqueueActions.collect = collect;
    enqueueActions.resolve = resolveEnqueueActions;
    return enqueueActions;
  }
  function resolveLog(_, snapshot, actionArgs, actionParams, {
    value,
    label
  }) {
    return [snapshot, {
      value: typeof value === "function" ? value(actionArgs, actionParams) : value,
      label
    }, undefined];
  }
  function executeLog({
    logger
  }, {
    value,
    label
  }) {
    if (label) {
      logger(label, value);
    } else {
      logger(value);
    }
  }
  function log(value = ({
    context,
    event
  }) => ({
    context,
    event
  }), label) {
    function log(_args, _params) {
      {
        throw new Error(`This isn't supposed to be called`);
      }
    }
    log.type = "xstate.log";
    log.value = value;
    log.label = label;
    log.resolve = resolveLog;
    log.execute = executeLog;
    return log;
  }
  exports.SpecialTargets = SpecialTargets;
  exports.emit = emit;
  exports.enqueueActions = enqueueActions;
  exports.forwardTo = forwardTo;
  exports.log = log;
  exports.sendParent = sendParent;
  exports.sendTo = sendTo;
});

// node_modules/xstate/dist/xstate.development.cjs.js
var require_xstate_development_cjs = __commonJS(function(exports) {
  Object.defineProperty(exports, "__esModule", { value: true });
  var dist_xstateActors = require_xstate_actors_development_cjs();
  var dist_xstateGuards = require_raise_3e76cf12_development_cjs();
  var StateMachine = require_StateMachine_a3dfb12d_development_cjs();
  var assign = require_assign_6e49963c_development_cjs();
  var log = require_log_ef4ad2a1_development_cjs();
  require_xstate_dev_development_cjs();
  function assertEvent(event, type) {
    const types = dist_xstateGuards.toArray(type);
    const matches = types.some((descriptor) => dist_xstateGuards.matchesEventDescriptor(event.type, descriptor));
    if (!matches) {
      const typesText = types.length === 1 ? `type matching "${types[0]}"` : `one of types matching "${types.join('", "')}"`;
      throw new Error(`Expected event ${JSON.stringify(event)} to have ${typesText}`);
    }
  }
  function createMachine(config, implementations) {
    return new StateMachine.StateMachine(config, implementations);
  }
  function mapState(snapshot, mapper) {
    const results = [];
    const findMapper = (currentMapper, nodePath) => {
      let mapper = currentMapper;
      for (const key of nodePath) {
        if (!mapper?.states) {
          return;
        }
        const states = mapper.states;
        if (!(key in states)) {
          return;
        }
        mapper = states[key];
      }
      return mapper;
    };
    const visited = new Set;
    for (const atomicNode of snapshot._nodes.filter(dist_xstateGuards.isAtomicStateNode)) {
      let current = atomicNode;
      while (current && !visited.has(current)) {
        visited.add(current);
        const nodeMapper = findMapper(mapper, current.path);
        if (nodeMapper?.map) {
          results.push({
            stateNode: current,
            result: nodeMapper.map(snapshot)
          });
        }
        current = current.parent;
      }
    }
    return results;
  }
  function createInertActorScope(actorLogic) {
    const self2 = dist_xstateGuards.createActor(actorLogic);
    const freshSystem = dist_xstateGuards.createSystem(self2, {
      clock: self2.system._clock,
      logger: self2.system._logger
    });
    self2.system = freshSystem;
    const inertActorScope = {
      self: self2,
      defer: () => {},
      id: "",
      logger: () => {},
      sessionId: "",
      stopChild: () => {},
      system: freshSystem,
      emit: () => {},
      actionExecutor: () => {}
    };
    return inertActorScope;
  }
  function getInitialSnapshot(actorLogic, ...[input]) {
    const actorScope = createInertActorScope(actorLogic);
    return actorLogic.getInitialSnapshot(actorScope, input);
  }
  function getNextSnapshot(actorLogic, snapshot, event) {
    const inertActorScope = createInertActorScope(actorLogic);
    inertActorScope.self._snapshot = snapshot;
    return actorLogic.transition(snapshot, event, inertActorScope);
  }
  function setup({
    schemas,
    actors,
    actions,
    guards,
    delays
  }) {
    return {
      assign: assign.assign,
      sendTo: log.sendTo,
      raise: dist_xstateGuards.raise,
      log: log.log,
      cancel: dist_xstateGuards.cancel,
      stopChild: dist_xstateGuards.stopChild,
      enqueueActions: log.enqueueActions,
      emit: log.emit,
      spawnChild: dist_xstateGuards.spawnChild,
      createStateConfig: (config) => config,
      createAction: (fn) => fn,
      createMachine: (config) => createMachine({
        ...config,
        schemas
      }, {
        actors,
        actions,
        guards,
        delays
      }),
      extend: (extended) => setup({
        schemas,
        actors,
        actions: {
          ...actions,
          ...extended.actions
        },
        guards: {
          ...guards,
          ...extended.guards
        },
        delays: {
          ...delays,
          ...extended.delays
        }
      })
    };
  }

  class SimulatedClock {
    constructor() {
      this.timeouts = new Map;
      this._now = 0;
      this._id = 0;
      this._flushing = false;
      this._flushingInvalidated = false;
    }
    now() {
      return this._now;
    }
    getId() {
      return this._id++;
    }
    setTimeout(fn, timeout) {
      this._flushingInvalidated = this._flushing;
      const id = this.getId();
      this.timeouts.set(id, {
        start: this.now(),
        timeout,
        fn
      });
      return id;
    }
    clearTimeout(id) {
      this._flushingInvalidated = this._flushing;
      this.timeouts.delete(id);
    }
    set(time) {
      if (this._now > time) {
        throw new Error("Unable to travel back in time");
      }
      this._now = time;
      this.flushTimeouts();
    }
    flushTimeouts() {
      if (this._flushing) {
        this._flushingInvalidated = true;
        return;
      }
      this._flushing = true;
      const sorted = [...this.timeouts].sort(([_idA, timeoutA], [_idB, timeoutB]) => {
        const endA = timeoutA.start + timeoutA.timeout;
        const endB = timeoutB.start + timeoutB.timeout;
        return endB > endA ? -1 : 1;
      });
      for (const [id, timeout] of sorted) {
        if (this._flushingInvalidated) {
          this._flushingInvalidated = false;
          this._flushing = false;
          this.flushTimeouts();
          return;
        }
        if (this.now() - timeout.start >= timeout.timeout) {
          this.timeouts.delete(id);
          timeout.fn.call(null);
        }
      }
      this._flushing = false;
    }
    increment(ms) {
      this._now += ms;
      this.flushTimeouts();
    }
  }
  function toPromise(actor) {
    return new Promise((resolve, reject) => {
      actor.subscribe({
        complete: () => {
          resolve(actor.getSnapshot().output);
        },
        error: reject
      });
    });
  }
  function transition(logic, snapshot, event) {
    const executableActions = [];
    const actorScope = createInertActorScope(logic);
    actorScope.actionExecutor = (action) => {
      executableActions.push(action);
    };
    const nextSnapshot = logic.transition(snapshot, event, actorScope);
    return [nextSnapshot, executableActions];
  }
  function initialTransition(logic, ...[input]) {
    const executableActions = [];
    const actorScope = createInertActorScope(logic);
    actorScope.actionExecutor = (action) => {
      executableActions.push(action);
    };
    const nextSnapshot = logic.getInitialSnapshot(actorScope, input);
    return [nextSnapshot, executableActions];
  }
  function getMicrosteps(machine, snapshot, event) {
    const actorScope = createInertActorScope(machine);
    const {
      microsteps
    } = dist_xstateGuards.macrostep(snapshot, event, actorScope, []);
    return microsteps;
  }
  function getInitialMicrosteps(machine, ...[input]) {
    const actorScope = createInertActorScope(machine);
    const initEvent = dist_xstateGuards.createInitEvent(input);
    const internalQueue = [];
    const preInitialSnapshot = machine._getPreInitialState(actorScope, initEvent, internalQueue);
    const first = dist_xstateGuards.initialMicrostep(machine.root, preInitialSnapshot, actorScope, initEvent, internalQueue);
    const {
      microsteps
    } = dist_xstateGuards.macrostep(first[0], initEvent, actorScope, internalQueue);
    return [first, ...microsteps];
  }
  function getNextTransitions(state) {
    const potentialTransitions = [];
    const atomicStates = state._nodes.filter(dist_xstateGuards.isAtomicStateNode);
    const visited = new Set;
    for (const stateNode of atomicStates) {
      for (const s of [stateNode].concat(dist_xstateGuards.getProperAncestors(stateNode, undefined))) {
        if (visited.has(s.id)) {
          continue;
        }
        visited.add(s.id);
        for (const [, transitions] of s.transitions) {
          potentialTransitions.push(...transitions);
        }
        if (s.always) {
          potentialTransitions.push(...s.always);
        }
      }
    }
    return potentialTransitions;
  }
  var defaultWaitForOptions = {
    timeout: Infinity
  };
  function waitFor(actorRef, predicate, options) {
    const resolvedOptions = {
      ...defaultWaitForOptions,
      ...options
    };
    return new Promise((res, rej) => {
      const {
        signal
      } = resolvedOptions;
      if (signal?.aborted) {
        rej(signal.reason);
        return;
      }
      let done = false;
      if (resolvedOptions.timeout < 0) {
        console.error("`timeout` passed to `waitFor` is negative and it will reject its internal promise immediately.");
      }
      const handle = resolvedOptions.timeout === Infinity ? undefined : setTimeout(() => {
        dispose();
        rej(new Error(`Timeout of ${resolvedOptions.timeout} ms exceeded`));
      }, resolvedOptions.timeout);
      const dispose = () => {
        clearTimeout(handle);
        done = true;
        sub?.unsubscribe();
        if (abortListener) {
          signal.removeEventListener("abort", abortListener);
        }
      };
      function checkEmitted(emitted) {
        if (predicate(emitted)) {
          dispose();
          res(emitted);
        }
      }
      let abortListener;
      let sub;
      checkEmitted(actorRef.getSnapshot());
      if (done) {
        return;
      }
      if (signal) {
        abortListener = () => {
          dispose();
          rej(signal.reason);
        };
        signal.addEventListener("abort", abortListener);
      }
      sub = actorRef.subscribe({
        next: checkEmitted,
        error: (err) => {
          dispose();
          rej(err);
        },
        complete: () => {
          dispose();
          rej(new Error(`Actor terminated without satisfying predicate`));
        }
      });
      if (done) {
        sub.unsubscribe();
      }
    });
  }
  exports.createEmptyActor = dist_xstateActors.createEmptyActor;
  exports.fromCallback = dist_xstateActors.fromCallback;
  exports.fromEventObservable = dist_xstateActors.fromEventObservable;
  exports.fromObservable = dist_xstateActors.fromObservable;
  exports.fromPromise = dist_xstateActors.fromPromise;
  exports.fromTransition = dist_xstateActors.fromTransition;
  exports.Actor = dist_xstateGuards.Actor;
  exports.__unsafe_getAllOwnEventDescriptors = dist_xstateGuards.getAllOwnEventDescriptors;
  exports.and = dist_xstateGuards.and;
  exports.cancel = dist_xstateGuards.cancel;
  exports.createActor = dist_xstateGuards.createActor;
  exports.getStateNodes = dist_xstateGuards.getStateNodes;
  exports.interpret = dist_xstateGuards.interpret;
  exports.isMachineSnapshot = dist_xstateGuards.isMachineSnapshot;
  exports.matchesState = dist_xstateGuards.matchesState;
  exports.not = dist_xstateGuards.not;
  exports.or = dist_xstateGuards.or;
  exports.pathToStateValue = dist_xstateGuards.pathToStateValue;
  exports.raise = dist_xstateGuards.raise;
  exports.spawnChild = dist_xstateGuards.spawnChild;
  exports.stateIn = dist_xstateGuards.stateIn;
  exports.stop = dist_xstateGuards.stop;
  exports.stopChild = dist_xstateGuards.stopChild;
  exports.toObserver = dist_xstateGuards.toObserver;
  exports.StateMachine = StateMachine.StateMachine;
  exports.StateNode = StateMachine.StateNode;
  exports.assign = assign.assign;
  exports.SpecialTargets = log.SpecialTargets;
  exports.emit = log.emit;
  exports.enqueueActions = log.enqueueActions;
  exports.forwardTo = log.forwardTo;
  exports.log = log.log;
  exports.sendParent = log.sendParent;
  exports.sendTo = log.sendTo;
  exports.SimulatedClock = SimulatedClock;
  exports.assertEvent = assertEvent;
  exports.createMachine = createMachine;
  exports.getInitialMicrosteps = getInitialMicrosteps;
  exports.getInitialSnapshot = getInitialSnapshot;
  exports.getMicrosteps = getMicrosteps;
  exports.getNextSnapshot = getNextSnapshot;
  exports.getNextTransitions = getNextTransitions;
  exports.initialTransition = initialTransition;
  exports.mapState = mapState;
  exports.setup = setup;
  exports.toPromise = toPromise;
  exports.transition = transition;
  exports.waitFor = waitFor;
});

// src/web/main.ts
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join as join3 } from "node:path";

// src/web/cli.ts
import { readFileSync as readFileSync2 } from "node:fs";
import { dirname, join as join2, resolve } from "node:path";

// src/web/quotes.ts
function normalise(s) {
  return s.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, "$1").replace(/[\u00a0\u2007\u202f]/g, " ").replace(/["'\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u2032\u2033\u00ab\u00bb]/g, "'").replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-").replace(/[*_]/g, "").replace(/\|/g, " ").replace(/\s+/g, " ").toLowerCase().trim();
}
function partsOf(quote) {
  return quote.split(/\.\.\.|\u2026/).map(normalise).filter((p) => p !== "");
}
var WORD = /[\p{L}\p{N}]/u;
var NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
var DIGIT = /\d/;
function bounded(page, k, p) {
  const first = p[0];
  const last = p[p.length - 1];
  const e = k + p.length;
  const before = page[k - 1] ?? " ";
  const after = page[e] ?? " ";
  const joins = (a, b) => WORD.test(a) && WORD.test(b) && !NO_SPACE.test(a) && !NO_SPACE.test(b);
  if (joins(before, first) || joins(last, after))
    return false;
  if (DIGIT.test(first) && /[.,]/.test(before) && DIGIT.test(page[k - 2] ?? ""))
    return false;
  if (DIGIT.test(last) && /[.,]/.test(after) && DIGIT.test(page[e + 1] ?? ""))
    return false;
  return true;
}
function quoteIn(normPage, quote) {
  const parts = partsOf(quote);
  if (parts.length === 0)
    return false;
  let at = 0;
  for (const p of parts) {
    let k = normPage.indexOf(p, at);
    while (k !== -1 && !bounded(normPage, k, p))
      k = normPage.indexOf(p, k + 1);
    if (k === -1)
      return false;
    at = k + p.length;
  }
  return true;
}
function tooShort(quote) {
  const parts = partsOf(quote);
  return parts.length === 0 || parts.some((p) => p.split(" ").filter((w) => WORD.test(w)).length < 2 && p.replace(/ /g, "").length < 8);
}
var QUOTE_MAX = 300;
function cut(s, n = QUOTE_MAX) {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}
var LIST = /^(\s*)(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
var ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
var FINDINGS = /^key (?:findings|claims)/i;
function indentOf(ws) {
  return ws.replace(/\t/g, "    ").length;
}
function units(lines, fenced, headings) {
  const out = [];
  let cur = null;
  let findingsLevel = null;
  let section = null;
  let prevBlank = false;
  const close = () => {
    if (cur)
      out.push({ start: cur.start, text: cur.parts.join(`
`), finding: cur.finding, section: cur.section });
    cur = null;
  };
  lines.forEach((l, i) => {
    if (fenced.has(i))
      return;
    const h = headings.get(i);
    if (h || ATX.test(l)) {
      close();
      if (h) {
        if (findingsLevel !== null && h.level <= findingsLevel)
          findingsLevel = section = null;
        if (FINDINGS.test(h.title)) {
          findingsLevel = h.level;
          section = i;
        }
      }
      prevBlank = false;
      return;
    }
    const blank = l.trim() === "";
    const m = LIST.exec(l);
    if (m && (cur === null || indentOf(m[1]) <= cur.indent)) {
      close();
      cur = { start: i, text: "", finding: findingsLevel !== null, section, indent: indentOf(m[1]), parts: [l] };
    } else if (cur !== null && !blank && (m || /^\s/.test(l) || !prevBlank)) {
      cur.parts.push(l);
    } else if (!blank) {
      close();
      out.push({ start: i, text: l, finding: false, section });
    }
    prevBlank = blank;
  });
  close();
  return out;
}
var OPEN_MARK = /["\u201c]/;
var CLOSE_MARK = /["\u201d]/g;
function extractQuotes(text) {
  const quotes = [];
  let rest = "";
  let pos = 0;
  const re = /\bquote:\s*/gi;
  const starts = [];
  for (let m = re.exec(text);m !== null; m = re.exec(text)) {
    if (OPEN_MARK.test(text[m.index + m[0].length] ?? ""))
      starts.push({ at: m.index, body: m.index + m[0].length + 1 });
  }
  starts.forEach((s, k) => {
    const limit = k + 1 < starts.length ? starts[k + 1].at : text.length;
    const seg = text.slice(s.body, limit);
    let end = -1;
    for (let m = CLOSE_MARK.exec(seg);m !== null; m = CLOSE_MARK.exec(seg))
      end = m.index;
    CLOSE_MARK.lastIndex = 0;
    const q = end === -1 ? seg : seg.slice(0, end);
    quotes.push(q);
    rest += text.slice(pos, s.at) + " ";
    pos = s.body + (end === -1 ? seg.length : end + 1);
  });
  rest += text.slice(pos);
  return { quotes, rest };
}
function isLocalPath(s) {
  return /^(?:~|\.{1,2})?\/[^\s/]/.test(s);
}
var isUrl = (s) => /^https?:\/\//i.test(s);
function trimBare(v, before) {
  for (let prev = "";prev !== v; ) {
    prev = v;
    v = v.replace(/[.,;:!?|*~]+$/, "");
    if (before === "_")
      v = v.replace(/_+$/, "");
    if (v.endsWith(")") && (v.match(/\(/g)?.length ?? 0) < (v.match(/\)/g)?.length ?? 0))
      v = v.slice(0, -1);
  }
  return v;
}
function sourcesOf(rest) {
  const out = [];
  const add = (v) => {
    if (v !== "" && !out.includes(v))
      out.push(v);
  };
  let left = "";
  let i = 0;
  while (i < rest.length) {
    const j = rest.indexOf("](", i);
    if (j === -1) {
      left += rest.slice(i);
      break;
    }
    let k = j + 2;
    while (rest[k] === " ")
      k++;
    let target = null;
    let m = k;
    if (rest[k] === "<") {
      const e = rest.indexOf(">", k);
      if (e !== -1 && !rest.slice(k, e).includes(`
`)) {
        target = rest.slice(k + 1, e);
        m = e + 1;
      }
    } else {
      let depth = 0;
      for (;m < rest.length; m++) {
        const c = rest[m];
        if (/\s/.test(c))
          break;
        if (c === "(")
          depth++;
        else if (c === ")") {
          if (depth === 0)
            break;
          depth--;
        }
      }
      target = rest.slice(k, m);
    }
    if (target !== null) {
      while (rest[m] === " ")
        m++;
      if (rest[m] === '"') {
        const e = rest.indexOf('"', m + 1);
        if (e !== -1)
          m = e + 1;
        while (rest[m] === " ")
          m++;
      }
      if (rest[m] === ")") {
        if (isUrl(target) || isLocalPath(target))
          add(target);
        left += rest.slice(i, j + 1) + " ";
        i = m + 1;
        continue;
      }
    }
    left += rest.slice(i, j + 2);
    i = j + 2;
  }
  const URL_RE = /https?:\/\/[^\s<>"'\]\[\x60]+/gi;
  for (const u of left.matchAll(URL_RE))
    add(trimBare(u[0], left[u.index - 1] ?? ""));
  const noUrls = left.replace(URL_RE, " ");
  for (const p of noUrls.matchAll(/(^|[\s(\x60*_])((?:~|\.{1,2})?\/[^\s\x60"'\]]+)/g)) {
    const v = trimBare(p[2], p[1]);
    if (isLocalPath(v))
      add(v);
  }
  return out;
}
var OWN = /(?:^|[\s(])own:/i;
function checkQuotes(lines, fenced, headings, lookup) {
  const items = [];
  let found = 0;
  let total = 0;
  const pages = new Map;
  const saved = (src) => {
    if (!pages.has(src)) {
      const t = lookup(src);
      pages.set(src, typeof t === "string" ? normalise(t) : t);
    }
    return pages.get(src);
  };
  const page = (src) => {
    const t = saved(src);
    return typeof t === "string" ? t : null;
  };
  const why = (src) => {
    const t = saved(src);
    if (t !== null && typeof t === "object")
      return src + ": " + t.refused;
    return isUrl(src) ? "no saved copy of " + src + ": web fetch " + src : "file not found: " + src;
  };
  const all = units(lines, fenced, headings);
  for (const s of new Set(all.flatMap((u) => u.section === null ? [] : [u.section]))) {
    const inSec = all.filter((u) => u.section === s);
    if (!inSec.some((u) => u.finding) && !inSec.some((u) => extractQuotes(u.text).quotes.length > 0 || OWN.test(u.text))) {
      items.push({ kind: "findings-no-quote", line: s + 1, text: "Key Findings carries no quote: give each finding its source and a quote, or mark it own:" });
    }
  }
  for (const u of all) {
    const { quotes, rest } = extractQuotes(u.text);
    const line = u.start + 1;
    const first = u.text.split(`
`)[0];
    if (u.finding && quotes.length === 0 && !OWN.test(u.text)) {
      items.push({ kind: "finding-no-quote", line, text: cut("finding without a quote or own: " + first) });
    }
    if (quotes.length === 0)
      continue;
    const sources = sourcesOf(rest);
    for (const q of quotes) {
      total++;
      const qs = '"' + cut(q, 80) + '"';
      if (sources.length === 0) {
        items.push({ kind: "quote-no-source", line, text: "quote without a source in its item: " + qs });
        continue;
      }
      if (tooShort(q)) {
        items.push({ kind: "quote-too-short", line, text: "quote too short to check: " + qs + "; copy the sentence from the page, at least two words" });
        continue;
      }
      const saved = sources.filter((s) => page(s) !== null);
      const missing = sources.filter((s) => page(s) === null);
      if (saved.some((s) => quoteIn(page(s), q))) {
        found++;
        continue;
      }
      const fix = missing.map(why).join("; ");
      if (saved.length === 0)
        items.push({ kind: "quote-no-copy", line, text: cut(fix + " (for the quote " + qs + ")") });
      else
        items.push({ kind: "quote-not-found", line, text: cut("quote not in the saved copy of " + saved.join(", ") + ": " + qs + (fix ? "; " + fix : "")) });
    }
  }
  return { items, found, total };
}
var QUOTE_NUDGE = 'For a quote the saved page does not hold: open the saved copy (web fetch <url> --grep "<two or three words of it>"), copy the sentence as the page has it, and correct the finding to what the page says. For a source with no saved copy: fetch it, then check again. A finding that is your own arithmetic or inference is marked own: with the inputs, not quoted.';

// src/web/check.ts
var NO_PAGES = () => null;
var QUOTE_MAX2 = 300;
var PARTICIPLE_B = "opened|read|fetched|searched|extracted|tried|taken|checked|attempted";
var BASE_B = "open|read|fetch|search|extract|try|take|check|attempt";
var PARTICIPLE_C = "opened|read|fetched|extracted|checked|searched";
var BASE_C = "open|read|fetch|extract|check|search";
function notTaken(participles, bases) {
  return new RegExp(String.raw`(?:(?<!\b(?:can|could)\s+)\bnot|(?<!\b(?:ca|could))n't)\s+(?:(?:yet|been|be)\s+){0,2}(?:${participles})\b|\b(?:did|do|does)(?:\s+not|n't)\s+(?:${bases})\b`, "i");
}
var ROUTE_NOT_TAKEN = notTaken(PARTICIPLE_B, BASE_B);
var PAGE_NOT_READ = notTaken(PARTICIPLE_C, BASE_C);
var EMPTY_CELL = /^(?:|-+|—+|–+|none|n\/a)$/i;
function cut2(s) {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > QUOTE_MAX2 ? one.slice(0, QUOTE_MAX2 - 1) + "…" : one;
}
function cellValue(c) {
  let v = c.trim();
  for (let prev = "";prev !== v; ) {
    prev = v;
    v = v.replace(/^[*_`]+|[*_`]+$/g, "").replace(/\.$/, "").trim();
  }
  return v;
}
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|"))
    s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|"))
    s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
}
var SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
function fencedLines(lines) {
  const out = new Set;
  let open = null;
  lines.forEach((l, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (open === null) {
      if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
        open = { ch: f[1][0], len: f[1].length };
        out.add(i);
      }
      return;
    }
    out.add(i);
    if (f && f[1][0] === open.ch && f[1].length >= open.len && f[2].trim() === "")
      open = null;
  });
  return out;
}
function atx(l) {
  const m = /^ {0,3}(#{1,6})(?:[ \t]|$)/.exec(l);
  if (!m)
    return null;
  let t = l.slice(m[0].length).trim();
  let j = t.length;
  while (j > 0 && t[j - 1] === "#")
    j--;
  if (j < t.length && (j === 0 || t[j - 1] === " " || t[j - 1] === "\t"))
    t = t.slice(0, j).trim();
  return { level: m[1].length, title: t };
}
function normTitle(t) {
  return t.replace(/[*_]/g, "").trim().replace(/^\d{1,9}[.)]\s*/, "");
}
function headings(lines, fenced) {
  const out = [];
  lines.forEach((l, i) => {
    if (fenced.has(i))
      return;
    const h = atx(l);
    if (h)
      out.push({ line: i, level: h.level, title: normTitle(h.title) });
  });
  return out;
}
function body(lines, fenced, hs, k) {
  const h = hs[k];
  const end = hs.slice(k + 1).find((n) => n.level <= h.level)?.line ?? lines.length;
  const out = [];
  for (let i = h.line + 1;i < end; i++)
    if (!fenced.has(i))
      out.push({ i, text: lines[i] });
  return out;
}
function tables(b) {
  const out = [];
  let cur = null;
  let prev = -2;
  for (const x of b) {
    const isRow = x.text.trim().startsWith("|");
    if (isRow && cur !== null && x.i === prev + 1)
      cur.push(x);
    else if (isRow)
      out.push(cur = [x]);
    else
      cur = null;
    prev = x.i;
  }
  return out;
}
var GAP_PASS = /^gap pass\b/i;
var BRIEF_CHECK = /^brief check/i;
var TASK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\](?:\s|$)/;
var GAPS = /^gaps/i;
function checkReport(report, lookup = NO_PAGES) {
  const lines = report.split(/\r?\n/);
  const fenced = fencedLines(lines);
  const hs = headings(lines, fenced);
  const open = [];
  let rows = 0;
  let ticked = 0;
  let total = 0;
  const briefIdx = hs.flatMap((h, k) => BRIEF_CHECK.test(h.title) ? [k] : []);
  if (briefIdx.length === 0) {
    open.push({ kind: "no-brief-check", line: null, text: "no Brief check section: add one unticked line for each thing the brief asks for" });
  }
  for (const k of briefIdx) {
    const tasks = body(lines, fenced, hs, k).flatMap((x) => {
      const m = TASK.exec(x.text);
      return m ? [{ ...x, ticked: m[1] !== " " }] : [];
    });
    ticked += tasks.filter((t) => t.ticked).length;
    total += tasks.length;
    if (tasks.length === 0) {
      open.push({ kind: "brief-empty", line: hs[k].line + 1, text: cut2(`${lines[hs[k].line]} lists nothing: add one unticked line for each thing the brief asks for`) });
    }
    for (const t of tasks)
      if (!t.ticked)
        open.push({ kind: "brief-unticked", line: t.i + 1, text: cut2(t.text) });
  }
  for (const k of hs.flatMap((h, k) => GAP_PASS.test(h.title) ? [k] : [])) {
    for (const table of tables(body(lines, fenced, hs, k))) {
      const col = splitRow(table[0].text).findIndex((c) => /second route/i.test(c));
      for (const x of table.slice(1)) {
        if (SEPARATOR.test(x.text))
          continue;
        const cells = splitRow(x.text);
        if (/^none$/i.test(cellValue(cells[0] ?? "")))
          continue;
        rows++;
        const cell = cellValue(cells[col === -1 ? 2 : col] ?? "");
        if (EMPTY_CELL.test(cell) || ROUTE_NOT_TAKEN.test(cell))
          open.push({ kind: "row", line: x.i + 1, text: cut2(x.text) });
      }
    }
  }
  hs.forEach((h, k) => {
    if (!GAPS.test(h.title))
      return;
    for (const x of body(lines, fenced, hs, k)) {
      if (PAGE_NOT_READ.test(x.text))
        open.push({ kind: "gaps-line", line: x.i + 1, text: cut2(x.text) });
    }
  });
  const q = checkQuotes(lines, fenced, new Map(hs.map((h) => [h.line, { level: h.level, title: h.title }])), lookup);
  open.push(...q.items);
  open.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { open, brief: briefIdx.length === 0 ? null : { ticked, total }, rows, quotes: { found: q.found, total: q.total } };
}
var CHECK_NUDGE = 'Each line above is work this run can still do. Take each by a route not used yet for it: the primary page, the saved copy (web fetch <url> --grep "<words>"), a second search, or a browser read (web fetch <url> --wait 6000). When a route answers the item, put the finding in the report and tick its Brief check line. When the second route fails too, add a row under Gap pass that names both routes and what each returned, and tick the line as a gap. Then run web check again: the report is done when it prints open=0.';
var QUOTE_KINDS = new Set(["finding-no-quote", "findings-no-quote", "quote-no-source", "quote-too-short", "quote-no-copy", "quote-not-found"]);
function closingText(items) {
  const blocks = [];
  if (items.some((o) => !QUOTE_KINDS.has(o.kind)))
    blocks.push(CHECK_NUDGE);
  if (items.some((o) => QUOTE_KINDS.has(o.kind)))
    blocks.push(QUOTE_NUDGE);
  return blocks.length === 0 ? null : blocks.join(`
`);
}
function renderCheck(file, r) {
  const lines = [`# web check file=${file} open=${r.open.length} brief=${r.brief === null ? "none" : `${r.brief.ticked}/${r.brief.total}`} quotes=${r.quotes.found}/${r.quotes.total} rows=${r.rows}`];
  for (const o of r.open)
    lines.push(o.line === null ? `- ${o.text}` : `- line ${o.line}: ${o.text}`);
  return lines.join(`
`);
}

// src/web/fetch.ts
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// node_modules/xstate/dist/xstate.development.cjs.mjs
var import_xstate_development_cjs = __toESM(require_xstate_development_cjs(), 1);

// src/web/fetch-machine.ts
function providerOf(route) {
  if (route === "exa")
    return "exa";
  if (route === "firecrawl" || route === "firecrawl-stealth")
    return "firecrawl";
  return null;
}
function nextRouteIndex(ctx) {
  for (let i = ctx.index + 1;i < ctx.routes.length; i++) {
    const route = ctx.routes[i];
    if (route === "firecrawl-stealth" && !ctx.anyBlocked)
      continue;
    const paid = providerOf(route);
    if (paid !== null && ctx.paidTimedOut.includes(paid))
      continue;
    return i;
  }
  return -1;
}
var fetchMachine = import_xstate_development_cjs.setup({
  types: {
    context: {},
    input: {},
    events: {},
    output: {}
  },
  guards: {
    hasNextRoute: ({ context }) => nextRouteIndex(context) !== -1,
    anyBlocked: ({ context }) => context.anyBlocked,
    isOk: ({ event }) => event.type === "OUTCOME" && event.outcome === "ok",
    isMissing: ({ event }) => event.type === "OUTCOME" && event.outcome === "missing"
  },
  actions: {
    advance: import_xstate_development_cjs.assign(({ context }) => {
      const index = nextRouteIndex(context);
      return { index, current: context.routes[index] ?? null };
    }),
    recordDeadline: import_xstate_development_cjs.assign(({ context }) => ({
      tried: [...context.tried, { route: context.current, outcome: "failed", detail: "timeout" }]
    })),
    record: import_xstate_development_cjs.assign(({ context, event }) => {
      if (event.type !== "OUTCOME")
        throw new Error(`fetchMachine: record got ${event.type}`);
      const route = context.current;
      const paid = providerOf(route);
      return {
        tried: [...context.tried, { route, outcome: event.outcome, detail: event.detail }],
        anyBlocked: context.anyBlocked || event.outcome === "blocked",
        paidTimedOut: event.timedOut && paid !== null && !context.paidTimedOut.includes(paid) ? [...context.paidTimedOut, paid] : context.paidTimedOut
      };
    }),
    clearCurrent: import_xstate_development_cjs.assign({ current: null }),
    end: import_xstate_development_cjs.assign((_, params) => ({ status: params.status }))
  }
}).createMachine({
  id: "fetchRoutes",
  initial: "choosing",
  context: ({ input }) => ({
    routes: input.routes,
    index: -1,
    current: null,
    tried: [],
    anyBlocked: false,
    paidTimedOut: [],
    status: null
  }),
  states: {
    choosing: {
      always: [
        { guard: "hasNextRoute", target: "trying", actions: "advance" },
        { guard: "anyBlocked", target: "blocked" },
        { target: "failed" }
      ]
    },
    trying: {
      on: {
        OUTCOME: [
          { guard: "isOk", target: "ok", actions: "record" },
          { guard: "isMissing", target: "missing", actions: "record" },
          { target: "choosing", actions: ["record", "clearCurrent"] }
        ],
        DEADLINE: { target: "outOfTime", actions: ["recordDeadline", "clearCurrent"] }
      }
    },
    outOfTime: {
      always: [{ guard: "anyBlocked", target: "blocked" }, { target: "failed" }]
    },
    ok: { type: "final", entry: { type: "end", params: { status: "ok" } } },
    missing: { type: "final", entry: { type: "end", params: { status: "missing" } } },
    blocked: { type: "final", entry: { type: "end", params: { status: "blocked" } } },
    failed: { type: "final", entry: { type: "end", params: { status: "failed" } } }
  },
  output: ({ context }) => {
    if (context.status === null)
      throw new Error("fetchMachine: output read before a final state");
    return {
      status: context.status,
      tried: context.tried,
      via: context.status === "ok" ? context.current : null
    };
  }
});

// src/web/judge.ts
var CHALLENGE_MARKERS = ["just a moment", "cf-chl", "enable javascript and cookies", "access denied", "captcha"];
var MIN_PAGE_CHARS = 500;
var CHALLENGE_MAX_CHARS = 3000;
function isChallenge(text) {
  if (text.length >= CHALLENGE_MAX_CHARS)
    return false;
  const lower = text.toLowerCase();
  return CHALLENGE_MARKERS.some((m) => lower.includes(m));
}
function judge(answer, minChars) {
  if (answer.kind === "timeout")
    return { outcome: "failed", detail: "timeout", timedOut: true };
  if (answer.kind === "error")
    return { outcome: "failed", detail: answer.detail, timedOut: false };
  const { status, text } = answer;
  const code = String(status);
  if (status === 404 || status === 410)
    return { outcome: "missing", detail: code, timedOut: false };
  if (status === 401 || status === 403 || status === 429)
    return { outcome: "blocked", detail: code, timedOut: false };
  if (status === 402 || status >= 500)
    return { outcome: "failed", detail: code, timedOut: false };
  if (status >= 200 && status < 300) {
    if (isChallenge(text))
      return { outcome: "blocked", detail: "challenge", timedOut: false };
    if (text.trim().length < minChars)
      return { outcome: "blocked", detail: "short", timedOut: false };
    return { outcome: "ok", detail: "ok", timedOut: false };
  }
  return { outcome: "failed", detail: code, timedOut: false };
}

// src/web/html.ts
var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function codePoint(n) {
  if (!Number.isFinite(n) || n <= 0 || n > 1114111 || n >= 55296 && n <= 57343)
    return "�";
  return String.fromCodePoint(n);
}
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    const lower = e.toLowerCase();
    if (lower.startsWith("#x"))
      return codePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#"))
      return ENTITIES[lower] ?? codePoint(parseInt(lower.slice(1), 10));
    return ENTITIES[lower] ?? m;
  });
}
function htmlTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decode(m[1]).replace(/\s+/g, " ").trim() : "";
}
function htmlToText(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of ["script", "style", "nav", "header", "footer", "noscript", "template", "svg"]) {
    s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
  }
  s = s.replace(/<head\b[\s\S]*?<\/head\s*>/gi, " ");
  s = s.replace(/<a\b[^>]*?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, _q, d1, d2, d3, inner) => {
    const href = d1 ?? d2 ?? d3 ?? "";
    const label = (inner ?? "").replace(/<[^>]+>/g, "").trim();
    if (!href || href.startsWith("#") || href.startsWith("javascript:"))
      return label;
    return label ? `${label} (${href})` : href;
  });
  s = s.replace(/<(br|hr)\b[^>]*>/gi, `
`);
  s = s.replace(/<\/?(p|div|section|article|main|li|ul|ol|tr|table|h[1-6]|pre|blockquote|dd|dt|dl)\b[^>]*>/gi, `
`);
  s = s.replace(/<[^>]+>/g, "");
  s = decode(s);
  return s.split(`
`).map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim()).join(`
`).replace(/\n{3,}/g, `

`).trim();
}

// src/web/providers.ts
var KEY_VARS = {
  exa: "EXA_API_KEY",
  tinyfish: "TINYFISH_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY"
};
function keysOf(deps, provider) {
  return (deps.env[KEY_VARS[provider]] ?? "").split(",").map((k) => k.trim()).filter((k) => k.length > 0);
}
function allKeys(deps) {
  return ["exa", "tinyfish", "firecrawl"].flatMap((p) => keysOf(deps, p));
}
function makeRedactor(deps) {
  const keys = allKeys(deps).filter((k) => k.length >= 4);
  return (s) => keys.reduce((acc, k) => acc.split(k).join("***"), s);
}
function isConfigured(deps, provider) {
  return keysOf(deps, provider).length > 0;
}
function detect(deps) {
  return {
    exa: isConfigured(deps, "exa"),
    tinyfish: isConfigured(deps, "tinyfish"),
    firecrawl: isConfigured(deps, "firecrawl"),
    browser: deps.which("agent-browser"),
    bird: deps.which("bird")
  };
}
function isTimeout(e) {
  const name = e?.name;
  return name === "TimeoutError" || name === "AbortError";
}
async function httpCall(deps, url, init, timeoutMs) {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = deps.signal ? AbortSignal.any([timeout, deps.signal]) : timeout;
    const res = await deps.http(url, { ...init, signal });
    const body = await res.text();
    return { kind: "response", status: res.status, contentType: res.headers.get("content-type") ?? "", body };
  } catch (e) {
    if (isTimeout(e))
      return { kind: "timeout" };
    return { kind: "error", detail: "network" };
  }
}
async function withKey(deps, provider, call) {
  const keys = keysOf(deps, provider);
  if (keys.length === 0)
    throw new Error(`withKey: ${KEY_VARS[provider]} is not set`);
  const first = Math.floor(deps.random() * keys.length) % keys.length;
  const r = await call(keys[first]);
  if (r.kind === "response" && (r.status === 401 || r.status === 402) && keys.length > 1) {
    const others = keys.filter((_, i) => i !== first);
    return call(others[Math.floor(deps.random() * others.length) % others.length]);
  }
  return r;
}
function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return;
  }
}
function siteQuery(q) {
  if (q.domains.length === 0)
    return q.query;
  return `${q.query} ${q.domains.map((d) => `site:${d}`).join(" OR ")}`;
}
function toDate(v) {
  if (typeof v !== "string" || v.length < 10)
    return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
  return m ? m[1] : null;
}
function str(v) {
  return typeof v === "string" ? v : "";
}
function skipOf(r) {
  if (r.kind === "timeout")
    return { kind: "skip", http: "timeout" };
  if (r.kind === "error")
    return { kind: "skip", http: r.detail };
  if (r.status < 200 || r.status >= 300)
    return { kind: "skip", http: String(r.status) };
  return null;
}
async function searchWith(deps, provider, q) {
  const t = deps.searchTimeoutMs;
  if (provider === "exa") {
    const payload = {
      query: q.query,
      numResults: q.n,
      type: "auto",
      contents: { highlights: { maxCharacters: 300 } }
    };
    if (q.domains.length > 0)
      payload.includeDomains = q.domains;
    if (q.since)
      payload.startPublishedDate = `${q.since}T00:00:00.000Z`;
    if (q.until)
      payload.endPublishedDate = `${q.until}T23:59:59.999Z`;
    const r = await withKey(deps, "exa", (key) => httpCall(deps, "https://api.exa.ai/search", {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }, t));
    const skip = skipOf(r);
    if (skip)
      return skip;
    const body = parseJson(r.body);
    if (!body || !Array.isArray(body.results))
      return { kind: "skip", http: "bad-answer" };
    return {
      kind: "hits",
      hits: body.results.map((x) => ({
        title: str(x.title),
        url: str(x.url),
        date: toDate(x.publishedDate),
        snippet: Array.isArray(x.highlights) ? x.highlights.filter((h) => typeof h === "string").join(" ") : ""
      }))
    };
  }
  if (provider === "tinyfish") {
    const r = await withKey(deps, "tinyfish", (key) => httpCall(deps, `https://api.search.tinyfish.ai?query=${encodeURIComponent(siteQuery(q))}`, {
      method: "GET",
      headers: { "X-API-Key": key }
    }, t));
    const skip = skipOf(r);
    if (skip)
      return skip;
    const body = parseJson(r.body);
    if (!body || !Array.isArray(body.results))
      return { kind: "skip", http: "bad-answer" };
    return {
      kind: "hits",
      hits: body.results.map((x) => ({ title: str(x.title), url: str(x.url), date: toDate(x.published_date ?? x.date), snippet: str(x.snippet) }))
    };
  }
  const r = await withKey(deps, "firecrawl", (key) => httpCall(deps, "https://api.firecrawl.dev/v2/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: siteQuery(q), limit: q.n })
  }, t));
  const skip = skipOf(r);
  if (skip)
    return skip;
  const body = parseJson(r.body);
  if (!body || body.success !== true || !body.data)
    return { kind: "skip", http: "bad-answer" };
  const list = Array.isArray(body.data) ? body.data : body.data.web ?? [];
  return {
    kind: "hits",
    hits: list.map((x) => ({ title: str(x.title), url: str(x.url), date: toDate(x.date ?? x.publishedDate), snippet: str(x.description ?? x.markdown) }))
  };
}
function providerError(r) {
  if (r.kind === "timeout")
    return { kind: "timeout" };
  if (r.kind === "error")
    return { kind: "error", detail: r.detail };
  if (r.status < 200 || r.status >= 300)
    return { kind: "error", detail: `provider-http${r.status}` };
  return null;
}
async function fetchTinyfish(deps, url) {
  const r = await withKey(deps, "tinyfish", (key) => httpCall(deps, "https://api.fetch.tinyfish.ai", {
    method: "POST",
    headers: { "X-API-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ urls: [url], format: "markdown", links: false, image_links: false })
  }, deps.fetchTimeoutMs));
  const err = providerError(r);
  if (err)
    return err;
  const body = parseJson(r.body);
  const hit = body?.results?.[0];
  if (hit) {
    const text = typeof hit.text === "string" ? hit.text : hit.text == null ? "" : JSON.stringify(hit.text);
    return { kind: "page", status: 200, text, title: str(hit.title) };
  }
  const e = body?.errors?.[0];
  if (e && typeof e.status === "number")
    return { kind: "page", status: e.status, text: "", title: "" };
  return { kind: "error", detail: "provider-error" };
}
async function fetchExa(deps, url) {
  const r = await withKey(deps, "exa", (key) => httpCall(deps, "https://api.exa.ai/contents", {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ urls: [url], text: true })
  }, deps.fetchTimeoutMs));
  const err = providerError(r);
  if (err)
    return err;
  const body = parseJson(r.body);
  const hit = body?.results?.[0];
  if (hit)
    return { kind: "page", status: 200, text: str(hit.text), title: str(hit.title) };
  const code = body?.statuses?.[0]?.error?.httpStatusCode;
  if (typeof code === "number")
    return { kind: "page", status: code, text: "", title: "" };
  return { kind: "error", detail: "provider-error" };
}
async function fetchFirecrawl(deps, url, stealth, wait) {
  const payload = { url, formats: ["markdown"], onlyMainContent: true };
  if (wait !== null)
    payload.waitFor = wait;
  if (stealth)
    payload.proxy = "stealth";
  const r = await withKey(deps, "firecrawl", (key) => httpCall(deps, "https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }, deps.fetchTimeoutMs));
  const err = providerError(r);
  if (err)
    return err;
  const body = parseJson(r.body);
  if (!body || body.success !== true || !body.data)
    return { kind: "error", detail: "provider-error" };
  const meta = body.data.metadata ?? {};
  const title = Array.isArray(meta.title) ? meta.title[0] ?? "" : meta.title ?? "";
  return { kind: "page", status: typeof meta.statusCode === "number" ? meta.statusCode : 200, text: body.data.markdown ?? "", title };
}
var UA = "Mozilla/5.0 (compatible; web-fetch/1.0; +https://github.com/)";
var TEXT_TYPES = /^(text\/markdown|text\/x-markdown|text\/plain|application\/json|text\/csv|application\/x-yaml|text\/yaml|application\/yaml|application\/xml|text\/xml)/i;
async function fetchPlainText(deps, url) {
  const r = await httpCall(deps, url, {
    headers: { Accept: "text/markdown, text/plain;q=0.9, */*;q=0.5", "User-Agent": UA },
    redirect: "follow"
  }, deps.fetchTimeoutMs);
  if (r.kind !== "response")
    return r.kind === "timeout" ? r : { kind: "error", detail: r.detail };
  const ok = r.status >= 200 && r.status < 300;
  if (ok && !TEXT_TYPES.test(r.contentType))
    return { kind: "error", detail: "not-text" };
  return { kind: "page", status: r.status, text: ok ? r.body : r.body.slice(0, 2999), title: "", contentType: r.contentType };
}
function isTextType(contentType) {
  return /^(text\/|application\/(xhtml\+xml|xml|json|[\w.+-]*\+(json|xml)|x-yaml|yaml|javascript|x-ndjson)\b)/i.test(contentType.trim());
}
async function fetchPlainHtml(deps, url) {
  const r = await httpCall(deps, url, {
    headers: { Accept: "text/html, text/markdown;q=0.9, */*;q=0.5", "User-Agent": UA },
    redirect: "follow"
  }, deps.fetchTimeoutMs);
  if (r.kind !== "response")
    return r.kind === "timeout" ? r : { kind: "error", detail: r.detail };
  if (/^application\/pdf/i.test(r.contentType))
    return { kind: "error", detail: "pdf" };
  const sniffHtml = /^\s*<(!doctype|html)/i.test(r.body);
  if (!isTextType(r.contentType) && !(r.contentType === "" && sniffHtml))
    return { kind: "error", detail: "not-text" };
  const isHtml = /html/i.test(r.contentType) || sniffHtml;
  const text = isHtml ? htmlToText(r.body) : r.body;
  return { kind: "page", status: r.status, text, title: isHtml ? htmlTitle(r.body) : "", contentType: r.contentType };
}
var BROWSER_TITLE_TIMEOUT_MS = 1e4;
var browserQueue = Promise.resolve();
function fetchBrowser(deps, url, wait) {
  const run = async () => {
    const session = `web-${deps.pid}`;
    const t = deps.fetchTimeoutMs;
    const start = deps.now();
    const left = () => Math.max(1, t - (deps.now() - start));
    const probe = await httpCall(deps, url, { headers: { Accept: "text/html, */*;q=0.5", "User-Agent": UA }, redirect: "follow" }, t);
    if (probe.kind === "response" && (probe.status === 404 || probe.status === 410)) {
      return { kind: "page", status: probe.status, text: "", title: "" };
    }
    if (deps.signal?.aborted)
      return { kind: "timeout" };
    try {
      const open = await deps.exec("agent-browser", ["--session", session, "open", url], t, deps.signal);
      if (open.timedOut)
        return { kind: "timeout" };
      if (open.code !== 0)
        return { kind: "error", detail: "browser-open" };
      if (wait !== null) {
        if (wait >= left())
          return { kind: "timeout" };
        const w = await deps.exec("agent-browser", ["--session", session, "wait", String(wait)], left(), deps.signal);
        if (w.timedOut)
          return { kind: "timeout" };
        if (w.code !== 0)
          return { kind: "error", detail: "browser-wait" };
      }
      const title = await deps.exec("agent-browser", ["--session", session, "get", "title"], Math.min(BROWSER_TITLE_TIMEOUT_MS, left()), deps.signal);
      if (title.timedOut)
        return { kind: "timeout" };
      const body = await deps.exec("agent-browser", ["--session", session, "get", "text", "body"], left(), deps.signal);
      if (body.timedOut)
        return { kind: "timeout" };
      if (body.code !== 0)
        return { kind: "error", detail: "browser-text" };
      return { kind: "page", status: 200, text: body.stdout.trim(), title: title.code === 0 ? title.stdout.trim() : "" };
    } finally {
      await deps.exec("agent-browser", ["--session", session, "close"], 15000);
    }
  };
  const p = browserQueue.then(run, run);
  browserQueue = p.catch(() => {
    return;
  });
  return p;
}
async function fetchBird(deps, url, handle = null) {
  const args = handle === null ? ["--backend", "fxtwitter", "read", url, "--plain"] : ["--backend", "fxtwitter", "user-tweets", handle, "--plain"];
  const r = await deps.exec("bird", args, deps.fetchTimeoutMs, deps.signal);
  if (r.timedOut)
    return { kind: "timeout" };
  if (r.code !== 0 && handle !== null)
    return { kind: "error", detail: "bird-error" };
  if (r.code !== 0) {
    if (/not found|404|does not exist/i.test(r.stderr + r.stdout))
      return { kind: "page", status: 404, text: "", title: "" };
    return { kind: "error", detail: "bird-error" };
  }
  const text = r.stdout.trim();
  const firstLine = text.split(`
`).find((l) => l.trim().length > 0) ?? "";
  return { kind: "page", status: 200, text, title: firstLine.replace(/:$/, "").trim() };
}

// src/web/fetch.ts
var TEXT_EXT = /\.(md|txt|json|xml|csv|yaml|yml)$/i;
function isTextLike(url) {
  return url.hostname === "raw.githubusercontent.com" || TEXT_EXT.test(url.pathname);
}
function isPdf(url) {
  return /\.pdf$/i.test(url.pathname);
}
function isXStatus(url) {
  const host = url.hostname.replace(/^(www\.|mobile\.)/, "");
  if (host !== "x.com" && host !== "twitter.com")
    return false;
  return /^\/[^/]+\/status(es)?\/\d+/.test(url.pathname);
}
var X_RESERVED = new Set([
  "home",
  "explore",
  "search",
  "notifications",
  "messages",
  "settings",
  "i",
  "compose",
  "tos",
  "privacy",
  "login",
  "logout",
  "signup",
  "about",
  "jobs",
  "download",
  "bookmarks",
  "lists",
  "communities",
  "premium",
  "hashtag",
  "intent"
]);
function isXHost(url) {
  const host = url.hostname.replace(/^(www\.|mobile\.)/, "");
  return host === "x.com" || host === "twitter.com";
}
function xProfileHandle(url) {
  if (!isXHost(url))
    return null;
  const m = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(url.pathname);
  if (!m || X_RESERVED.has(m[1].toLowerCase()))
    return null;
  return m[1];
}
function planRoutes(url, cfg, wait) {
  if (wait !== null) {
    const r = [];
    if (cfg.firecrawl)
      r.push("firecrawl", "firecrawl-stealth");
    if (cfg.browser)
      r.push("browser");
    return r;
  }
  if (isPdf(url)) {
    const r = [];
    if (cfg.firecrawl)
      r.push("firecrawl");
    if (cfg.tinyfish)
      r.push("tinyfish");
    return r;
  }
  const r = [];
  if (cfg.bird && (isXStatus(url) || xProfileHandle(url) !== null))
    r.push("bird");
  if (isTextLike(url))
    r.push("plain");
  if (cfg.tinyfish)
    r.push("tinyfish");
  if (cfg.exa)
    r.push("exa");
  if (cfg.firecrawl)
    r.push("firecrawl", "firecrawl-stealth");
  if (cfg.browser)
    r.push("browser");
  r.push("plain-html");
  return r;
}
function runRoute(deps, route, url, wait) {
  switch (route) {
    case "bird":
      return fetchBird(deps, url, xProfileHandle(new URL(url)));
    case "plain":
      return fetchPlainText(deps, url);
    case "tinyfish":
      return fetchTinyfish(deps, url);
    case "exa":
      return fetchExa(deps, url);
    case "firecrawl":
      return fetchFirecrawl(deps, url, false, wait);
    case "firecrawl-stealth":
      return fetchFirecrawl(deps, url, true, wait);
    case "browser":
      return fetchBrowser(deps, url, wait);
    case "plain-html":
      return fetchPlainHtml(deps, url);
  }
}
function minCharsFor(route) {
  return route === "plain" || route === "bird" ? 1 : MIN_PAGE_CHARS;
}
function judgeRoute(answer, route, url) {
  const j = judge(answer, minCharsFor(route));
  if (route === "plain-html" && j.outcome === "ok" && isXHost(new URL(url)))
    return { outcome: "blocked", detail: "x-shell", timedOut: false };
  return j;
}
async function safeRunRoute(deps, route, url, wait) {
  try {
    return await runRoute(deps, route, url, wait);
  } catch {
    return { kind: "error", detail: "route-exception" };
  }
}
function beforeDeadline(p, ms) {
  if (ms <= 0)
    return Promise.resolve("deadline");
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("deadline"), ms);
    p.then((a) => {
      clearTimeout(timer);
      resolve(a);
    });
  });
}
async function runRoutes(deps, url, routes, wait = null) {
  const actor = import_xstate_development_cjs.createActor(fetchMachine, { input: { routes } });
  actor.start();
  const deadline = deps.now() + deps.urlTimeoutMs;
  const cut = new AbortController;
  const routeDeps = { ...deps, signal: cut.signal };
  let page = null;
  for (;; ) {
    const snap = actor.getSnapshot();
    if (snap.status === "done")
      break;
    if (snap.status === "error")
      throw snap.error;
    const route = snap.context.current;
    if (route === null)
      throw new Error(`runRoutes: machine in state ${String(snap.value)} without a route`);
    const answer = await beforeDeadline(safeRunRoute(routeDeps, route, url, wait), deadline - deps.now());
    if (answer === "deadline") {
      cut.abort();
      actor.send({ type: "DEADLINE" });
      continue;
    }
    const j = judgeRoute(answer, route, url);
    if (j.outcome === "ok" && answer.kind === "page")
      page = { text: answer.text, title: answer.title };
    actor.send({ type: "OUTCOME", outcome: j.outcome, detail: j.detail, timedOut: j.timedOut });
  }
  const out = actor.getSnapshot().output;
  actor.stop();
  const tried = out.tried.filter((t) => t.outcome !== "ok");
  return { status: out.status, via: out.via, tried, page: out.status === "ok" ? page : null };
}
function cacheDir(env) {
  if (env.WEB_CACHE_DIR)
    return env.WEB_CACHE_DIR;
  if (env.TMPDIR)
    return join(env.TMPDIR, "web-cache");
  return "/tmp/web-cache";
}
function cachePath(env, url) {
  return join(cacheDir(env), `${createHash("sha1").update(url).digest("hex")}.md`);
}
var CACHE_TTL_MS = 60 * 60 * 1000;
function parseCacheHeader(line) {
  if (!line.startsWith("# web fetch "))
    return null;
  const url = /\burl=(\S+)/.exec(line)?.[1];
  const via = /\bvia=(\S+)/.exec(line)?.[1];
  if (!url || !via)
    return null;
  const w = /\bwait=(\d+)\b/.exec(line)?.[1];
  return { url, via, title: /\btitle="([^"]*)"/.exec(line)?.[1] ?? "", wait: w === undefined ? null : Number(w) };
}
function parseCacheFile(raw) {
  const nl = raw.indexOf(`
`);
  const header = parseCacheHeader(nl === -1 ? raw : raw.slice(0, nl));
  return header === null ? null : { header, text: nl === -1 ? "" : raw.slice(nl + 1) };
}
function readCache(deps, file) {
  let raw;
  try {
    const st = statSync(file);
    if (deps.now() - st.mtimeMs >= CACHE_TTL_MS)
      return null;
    raw = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const c = parseCacheFile(raw);
  if (c === null)
    return null;
  return { via: c.header.via.replace(/^cache\((.*)\)$/, "$1"), wait: c.header.wait, title: c.header.title, text: c.text };
}
function readPage(file) {
  try {
    return parseCacheFile(readFileSync(file, "utf8"))?.text ?? null;
  } catch {
    return null;
  }
}
function firstLine(file) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(8192);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const s = buf.subarray(0, n).toString("utf8");
    const nl = s.indexOf(`
`);
    return nl === -1 ? s : s.slice(0, nl);
  } finally {
    closeSync(fd);
  }
}
function makeSavedCopy(env) {
  let index = null;
  const noFrag = (u) => u.replace(/#.*$/, "");
  const fromIndex = (u) => {
    if (index === null) {
      index = new Map;
      let names = [];
      try {
        names = readdirSync(cacheDir(env)).filter((n) => n.endsWith(".md"));
      } catch {
        names = [];
      }
      for (const n of names) {
        const file = join(cacheDir(env), n);
        try {
          const h = parseCacheHeader(firstLine(file));
          if (h === null)
            continue;
          const mtime = statSync(file).mtimeMs;
          const k = noFrag(h.url);
          const had = index.get(k);
          if (!had || had.mtime < mtime)
            index.set(k, { file, mtime });
        } catch {}
      }
    }
    return index.get(u)?.file ?? null;
  };
  return (url) => {
    for (const u of [url, noFrag(url)]) {
      const t = readPage(cachePath(env, u));
      if (t !== null)
        return t;
    }
    const file = fromIndex(noFrag(url));
    return file === null ? null : readPage(file);
  };
}
function cleanTitle(t) {
  return t.replace(/\s+/g, " ").replace(/"/g, "'").trim().slice(0, 200);
}
function triedText(tried) {
  return tried.length === 0 ? "-" : tried.map((t) => `${t.route}:${t.outcome === "ok" ? "ok" : t.detail}`).join(",");
}
var WRAPPED_CONTEXT = 100;
var PLAIN_NOTE = "[no regular-expression match; the pattern was read as plain text]";
var WRAPPED_NOTE = "[no line matched; these matches cross line breaks (whitespace joined to one space)]";
var WRAPPED_WINDOW = 3;
function grepWrapped(text, re) {
  const lines = text.split(`
`).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l !== "");
  const flat = lines.join(" ");
  const off = [];
  let at = 0;
  for (const l of lines) {
    off.push(at);
    at += l.length + 1;
  }
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  const spans = [];
  let matches = 0;
  let lastEnd = 0;
  for (let i = 0;i < lines.length; i++) {
    const win = lines.slice(i, i + WRAPPED_WINDOW).join(" ");
    const firstLen = lines[i].length;
    g.lastIndex = Math.max(0, lastEnd - off[i]);
    for (let m = g.exec(win);m !== null && m.index <= firstLen; m = g.exec(win)) {
      if (m[0].length === 0) {
        g.lastIndex++;
        continue;
      }
      matches++;
      const start = off[i] + m.index;
      lastEnd = start + m[0].length;
      const s0 = Math.max(0, start - WRAPPED_CONTEXT);
      const e0 = Math.min(flat.length, lastEnd + WRAPPED_CONTEXT);
      const last = spans[spans.length - 1];
      if (last && s0 <= last[1])
        last[1] = Math.max(last[1], e0);
      else
        spans.push([s0, e0]);
    }
  }
  if (matches === 0)
    return { out: "", matches: 0 };
  return { out: [WRAPPED_NOTE, spans.map(([s0, e0]) => flat.slice(s0, e0).trim()).join(`
--
`)].join(`
`), matches };
}
function grepByLine(text, re) {
  const lines = text.split(`
`);
  const hit = [];
  lines.forEach((l, i) => {
    re.lastIndex = 0;
    if (re.test(l))
      hit.push(i);
  });
  if (hit.length === 0)
    return { out: "", matches: 0 };
  const keep = new Set;
  for (const i of hit)
    for (let k = Math.max(0, i - 2);k <= Math.min(lines.length - 1, i + 2); k++)
      keep.add(k);
  const idx = [...keep].sort((a, b) => a - b);
  const parts = [];
  let prev = -2;
  for (const i of idx) {
    if (prev !== -2 && i !== prev + 1)
      parts.push("--");
    parts.push(lines[i]);
    prev = i;
  }
  return { out: parts.join(`
`), matches: hit.length };
}
function grepBoth(text, re) {
  const r = grepByLine(text, re);
  return r.matches > 0 ? r : grepWrapped(text, re);
}
function grepPage(text, g) {
  const escaped = g.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (g.re !== null) {
    const r = grepBoth(text, g.re);
    if (r.matches > 0 || escaped === g.text)
      return r;
  }
  const plain = grepBoth(text, new RegExp(escaped, "i"));
  if (plain.matches === 0)
    return plain;
  return { out: PLAIN_NOTE + `
` + plain.out, matches: plain.matches };
}
function writeCache(deps, file, content) {
  const tmp = `${file}.${deps.pid}.${Math.floor(deps.random() * 1e9)}.tmp`;
  try {
    mkdirSync(cacheDir(deps.env), { recursive: true });
    writeFileSync(tmp, content);
    renameSync(tmp, file);
    return true;
  } catch {
    try {
      unlinkSync(tmp);
    } catch {}
    return false;
  }
}
function shape(url, status, via, wait, tried, page, file, o) {
  const total = page.text.length;
  if (o.grep) {
    const g = grepPage(page.text, o.grep);
    const cutGrep = !o.full && g.out.length > o.maxChars;
    const shown = cutGrep ? g.out.slice(0, o.maxChars) : g.out;
    return { url, status, via, tried, chars: shown.length, total, truncated: cutGrep, title: cleanTitle(page.title), file, wait, matches: g.matches, text: shown, reason: null };
  }
  const cut = !o.full && total > o.maxChars;
  const text = cut ? page.text.slice(0, o.maxChars) : page.text;
  return { url, status, via, tried, chars: text.length, total, truncated: cut, title: cleanTitle(page.title), file, wait, matches: null, text, reason: null };
}
async function fetchOne(deps, cfg, rawUrl, o) {
  const url = new URL(rawUrl);
  const file = cachePath(deps.env, rawUrl);
  if (!o.noCache) {
    const hit = readCache(deps, file);
    const fits = hit !== null && (o.wait === null || hit.wait !== null && hit.wait >= o.wait);
    if (hit && fits)
      return shape(rawUrl, "ok", `cache(${hit.via})`, hit.wait, [], { text: hit.text, title: hit.title }, file, o);
  }
  const routes = planRoutes(url, cfg, o.wait);
  const run = await runRoutes(deps, rawUrl, routes, o.wait);
  if (run.status !== "ok" || run.page === null || run.via === null) {
    const reason = routes.length > 0 ? null : o.wait !== null ? "wait-needs-firecrawl-or-browser" : isPdf(url) ? "pdf-needs-firecrawl-or-tinyfish" : null;
    return { url: rawUrl, status: run.status, via: null, tried: run.tried, chars: 0, total: 0, truncated: false, title: "", file: null, wait: o.wait, matches: null, text: "", reason };
  }
  const redact = makeRedactor(deps);
  const page = { text: redact(run.page.text), title: redact(run.page.title) };
  const total = page.text.length;
  const header = `# web fetch status=ok url=${rawUrl} via=${run.via}${waitField(o.wait)} tried=${triedText(run.tried)} chars=${total}/${total} truncated=no title="${cleanTitle(page.title)}" file=${file}`;
  const written = writeCache(deps, file, `${header}
${page.text}`);
  return shape(rawUrl, "ok", run.via, o.wait, run.tried, page, written ? file : null, o);
}
function waitField(wait) {
  return wait === null ? "" : ` wait=${wait}`;
}
function headerLine(r) {
  if (r.status !== "ok") {
    return `# web fetch status=${r.status} url=${r.url}${waitField(r.wait)} tried=${triedText(r.tried)}${r.reason ? ` reason=${r.reason}` : ""}`;
  }
  const matches = r.matches === null ? "" : ` matches=${r.matches}`;
  const file = r.file === null ? "" : ` file=${r.file}`;
  return `# web fetch status=ok url=${r.url} via=${r.via}${waitField(r.wait)} tried=${triedText(r.tried)} chars=${r.chars}/${r.total} truncated=${r.truncated ? "yes" : "no"}${matches} title="${r.title}"${file}`;
}
function renderText(r) {
  const lines = [headerLine(r)];
  if (r.status === "blocked")
    lines.push("Every route was tried. Record this source as blocked, with the tried list.");
  if (r.status === "ok") {
    if (r.text.length > 0)
      lines.push(r.text);
    if (r.truncated && r.matches !== null) {
      lines.push(`[showing the first ${r.chars} characters of ${r.matches} matches. Narrow the pattern${r.file === null ? "" : ", or read the file above"}.]`);
    } else if (r.truncated) {
      lines.push(r.file === null ? `[cut at ${r.chars} of ${r.total} characters. The cache could not be written; use --full or --grep.]` : `[cut at ${r.chars} of ${r.total} characters. The whole page is in the file above; read it there or use --grep.]`);
    }
  }
  return lines.join(`
`);
}
async function fetchAll(deps, cfg, urls, o, onResult) {
  const results = new Array(urls.length);
  let next = 0;
  let printed = 0;
  const flush = () => {
    while (printed < urls.length && results[printed] !== undefined) {
      onResult(results[printed], printed);
      printed++;
    }
  };
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      results[i] = await fetchOne(deps, cfg, urls[i], o);
      flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, urls.length) }, worker));
  return results;
}

// src/web/types.ts
var SEARCH_PROVIDERS = ["exa", "tinyfish", "firecrawl"];

// src/web/search.ts
var NO_PROVIDER_MESSAGE = "web search: no search provider configured. Set EXA_API_KEY, TINYFISH_API_KEY or FIRECRAWL_API_KEY; TinyFish search is free (https://agent.tinyfish.ai/api-keys).";
function searchOrder(deps) {
  return SEARCH_PROVIDERS.filter((p) => isConfigured(deps, p));
}
async function runSearch(deps, q, forced, onWarn) {
  const order = forced ? [forced] : searchOrder(deps);
  const tried = [];
  const warnings = [];
  const answered = (p, hits) => ({
    provider: p,
    tried,
    results: hits.slice(0, q.n),
    requested: q.n,
    sinceIgnored: q.since !== null && p !== "exa",
    untilIgnored: q.until !== null && p !== "exa",
    warnings
  });
  let zeroAt = -1;
  for (let i = 0;i < order.length; i++) {
    const p = order[i];
    const r = await searchWith(deps, p, q);
    if (r.kind === "hits" && (r.hits.length > 0 || forced !== null))
      return answered(p, r.hits);
    const zero = r.kind === "hits";
    tried.push({ provider: p, http: zero ? "0" : r.http });
    if (zero)
      zeroAt = tried.length - 1;
    if (i + 1 < order.length || !zero) {
      const line = `WARN provider=${p} ${zero ? "results=0" : `http=${r.http}`} trying=${order[i + 1] ?? "none"}`;
      warnings.push(line);
      onWarn(line);
    }
  }
  if (zeroAt !== -1) {
    const [z] = tried.splice(zeroAt, 1);
    return answered(z.provider, []);
  }
  return { provider: null, tried, results: [], requested: q.n, sinceIgnored: false, untilIgnored: false, warnings };
}
function oneLine(s, max) {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}
function shapeHit(h) {
  return { title: oneLine(h.title, 300) || "no title", url: h.url, date: h.date, snippet: oneLine(h.snippet, 300) };
}
function lastLine(r) {
  const tried = r.tried.length === 0 ? "-" : r.tried.map((t) => `${t.provider}:${t.http}`).join(",");
  return `# web search provider=${r.provider ?? "none"} results=${r.results.length}/${r.requested} tried=${tried}${r.sinceIgnored ? " since=ignored" : ""}${r.untilIgnored ? " until=ignored" : ""}`;
}
function renderSearch(r) {
  const blocks = r.results.map((raw, i) => {
    const h = shapeHit(raw);
    return `${i + 1}. ${h.title}
   ${h.url}
   ${h.date ?? "no date"}
   ${h.snippet}`;
  });
  return [...blocks, lastLine(r)].join(`
`);
}

// src/web/cli.ts
class UsageError extends Error {
}
var USAGE = `usage:
  web search "<query>" [-n N] [--domain D]... [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--provider exa|tinyfish|firecrawl] [--json]
  web fetch <url>... [--max-chars N] [--grep PATTERN] [--full] [--no-cache] [--wait MS] [--json]
  web providers [--json]
  web check <report.md>... [--json]`;
var ACCEPTED = {
  search: ["-n", "--domain", "--since", "--until", "--provider", "--json"],
  fetch: ["--max-chars", "--grep", "--full", "--no-cache", "--wait", "--json"],
  providers: ["--json"],
  check: ["--json"]
};
var TAKES_VALUE = new Set(["-n", "--domain", "--since", "--until", "--provider", "--max-chars", "--grep", "--wait"]);
function parse(sub, args) {
  const accepted = ACCEPTED[sub];
  const positional = [];
  const opts = new Map;
  for (let i = 0;i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("-") && a.length > 1) {
      let name = a;
      let value;
      const eq = a.indexOf("=");
      if (a.startsWith("--") && eq !== -1) {
        name = a.slice(0, eq);
        value = a.slice(eq + 1);
      }
      if (!accepted.includes(name))
        throw new UsageError(`web ${sub}: unknown option ${name}. Accepted: ${accepted.join(" ")}`);
      if (TAKES_VALUE.has(name)) {
        if (value === undefined) {
          value = args[++i];
          if (value === undefined)
            throw new UsageError(`web ${sub}: option ${name} needs a value`);
        }
      } else if (value !== undefined) {
        throw new UsageError(`web ${sub}: option ${name} takes no value`);
      } else
        value = "";
      opts.set(name, [...opts.get(name) ?? [], value]);
      continue;
    }
    positional.push(a);
  }
  return { positional, opts };
}
function one(p, sub, name) {
  const v = p.opts.get(name);
  if (!v)
    return;
  if (v.length > 1)
    throw new UsageError(`web ${sub}: option ${name} given more than once`);
  return v[0];
}
function intIn(sub, name, v, min, max) {
  if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > max) {
    throw new UsageError(`web ${sub}: ${name} must be a whole number from ${min} to ${max}, got "${v}"`);
  }
  return Number(v);
}
function dateOpt(p, name) {
  const v = one(p, "search", name) ?? null;
  if (v !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) {
    throw new UsageError(`web search: ${name} must be YYYY-MM-DD, got "${v}"`);
  }
  return v;
}
async function cmdSearch(deps, io, args) {
  const p = parse("search", args);
  if (p.positional.length !== 1 || p.positional[0].trim() === "")
    throw new UsageError("web search: give exactly one query in quotes");
  const nRaw = one(p, "search", "-n");
  const n = nRaw === undefined ? 5 : intIn("search", "-n", nRaw, 1, 20);
  const since = dateOpt(p, "--since");
  const until = dateOpt(p, "--until");
  if (since !== null && until !== null && until < since) {
    throw new UsageError(`web search: --until ${until} is earlier than --since ${since}`);
  }
  const providerRaw = one(p, "search", "--provider");
  let forced = null;
  if (providerRaw !== undefined) {
    if (!SEARCH_PROVIDERS.includes(providerRaw)) {
      throw new UsageError(`web search: --provider must be one of ${SEARCH_PROVIDERS.join(", ")}, got "${providerRaw}"`);
    }
    forced = providerRaw;
  }
  const domains = p.opts.get("--domain") ?? [];
  for (const d of domains)
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d))
      throw new UsageError(`web search: --domain must be a host name, got "${d}"`);
  const json = p.opts.has("--json");
  if (forced !== null && keysOf(deps, forced).length === 0) {
    io.err(`web search: --provider ${forced} is not configured (${forced.toUpperCase()}_API_KEY not set)`);
    return 1;
  }
  if (forced === null && searchOrder(deps).length === 0) {
    io.err(NO_PROVIDER_MESSAGE);
    return 1;
  }
  const r = await runSearch(deps, { query: p.positional[0], n, domains, since, until }, forced, (w) => {
    if (!json)
      io.out(w);
  });
  if (json) {
    io.out(JSON.stringify({
      provider: r.provider,
      tried: r.tried,
      requested: r.requested,
      since: since === null ? null : r.sinceIgnored ? "ignored" : since,
      until: until === null ? null : r.untilIgnored ? "ignored" : until,
      warnings: r.warnings,
      results: r.results.map(shapeHit)
    }));
  } else {
    io.out(renderSearch(r));
  }
  return r.provider === null ? 1 : 0;
}
async function cmdFetch(deps, io, args) {
  const p = parse("fetch", args);
  if (p.positional.length === 0)
    throw new UsageError("web fetch: give at least one URL");
  for (const u of p.positional) {
    let ok = false;
    try {
      const x = new URL(u);
      ok = x.protocol === "http:" || x.protocol === "https:";
    } catch {
      ok = false;
    }
    if (!ok)
      throw new UsageError(`web fetch: not an http(s) URL: "${u}"`);
  }
  const maxRaw = one(p, "fetch", "--max-chars");
  const grepRaw = one(p, "fetch", "--grep");
  const waitRaw = one(p, "fetch", "--wait");
  let grep = null;
  if (grepRaw !== undefined) {
    let re;
    try {
      re = new RegExp(grepRaw, "i");
    } catch {
      re = null;
    }
    grep = { text: grepRaw, re };
  }
  const o = {
    maxChars: maxRaw === undefined ? 12000 : intIn("fetch", "--max-chars", maxRaw, 1, 1e8),
    full: p.opts.has("--full"),
    grep,
    noCache: p.opts.has("--no-cache"),
    wait: waitRaw === undefined ? null : intIn("fetch", "--wait", waitRaw, 1, 30000)
  };
  const json = p.opts.has("--json");
  const cfg = detect(deps);
  const results = await fetchAll(deps, cfg, p.positional, o, (r) => {
    if (!json)
      io.out(renderText(r));
  });
  if (json) {
    io.out(JSON.stringify({
      results: results.map((r) => ({
        url: r.url,
        status: r.status,
        via: r.via,
        tried: r.tried,
        chars: r.chars,
        total: r.total,
        truncated: r.truncated,
        title: r.title,
        file: r.file,
        wait: r.wait,
        matches: r.matches,
        text: r.text,
        reason: r.reason
      }))
    }));
  }
  return results.every((r) => r.status === "ok") ? 0 : 1;
}
function cmdProviders(deps, io, args) {
  const p = parse("providers", args);
  if (p.positional.length > 0)
    throw new UsageError(`web providers: takes no arguments, got "${p.positional[0]}"`);
  const cfg = detect(deps);
  const keyLine = (prov) => {
    const n = keysOf(deps, prov).length;
    const v = `${prov.toUpperCase()}_API_KEY`;
    return n > 0 ? { configured: true, why: `${n} key${n === 1 ? "" : "s"} in ${v}` } : { configured: false, why: `${v} not set` };
  };
  const rows = [
    { name: "exa", ...keyLine("exa"), serves: "search, fetch" },
    { name: "tinyfish", ...keyLine("tinyfish"), serves: "search (free), fetch" },
    { name: "firecrawl", ...keyLine("firecrawl"), serves: "search, fetch (also stealth proxy after a block)" },
    { name: "plain", configured: true, why: "always", serves: "fetch" },
    { name: "browser", configured: cfg.browser, why: cfg.browser ? "agent-browser on PATH" : "agent-browser not on PATH", serves: "fetch" },
    { name: "bird", configured: cfg.bird, why: cfg.bird ? "bird on PATH" : "bird not on PATH", serves: "fetch of x.com/twitter.com status and profile links (--backend fxtwitter)" }
  ];
  const sOrder = searchOrder(deps);
  const fOrder = ["cache", ...planRoutes(new URL("https://x.com/a/status/1.md"), cfg, null).map((r) => r === "plain" ? "plain(text-like URL)" : r === "bird" ? "bird(X status or profile link)" : r === "firecrawl-stealth" ? "firecrawl-stealth(after a block)" : r)];
  if (p.opts.has("--json")) {
    io.out(JSON.stringify({ providers: rows, searchOrder: sOrder, fetchOrder: fOrder }));
    return 0;
  }
  for (const r of rows) {
    io.out(`${r.name.padEnd(10)} ${(r.configured ? "configured" : "not configured").padEnd(15)} ${r.why.padEnd(28)} ${r.serves}`);
  }
  io.out(`search order: ${sOrder.length > 0 ? sOrder.join(" > ") : "none (no search key set)"}`);
  io.out(`fetch order: ${fOrder.join(" > ")}`);
  return 0;
}
function readText(file) {
  try {
    return readFileSync2(file, "utf8");
  } catch {
    return null;
  }
}
function savedPages(env, reportFile) {
  const urls = makeSavedCopy(env);
  const self2 = resolve(reportFile);
  return (src) => {
    if (/^https?:\/\//i.test(src))
      return urls(src);
    const path = src.startsWith("~/") ? join2(env.HOME ?? "~", src.slice(2)) : resolve(dirname(self2), src);
    if (path === self2)
      return { refused: "a report cannot be its own source" };
    const t = readText(path);
    if (t !== null || !/%[0-9a-f]{2}/i.test(path))
      return t;
    try {
      return readText(decodeURIComponent(path));
    } catch {
      return null;
    }
  };
}
function cmdCheck(deps, io, args) {
  const p = parse("check", args);
  if (p.positional.length === 0)
    throw new UsageError("web check: give at least one report file");
  const json = p.opts.has("--json");
  const reports = [];
  for (const file of p.positional) {
    let text;
    try {
      text = readFileSync2(file, "utf8");
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      reports.push({ file, open: 0, brief: null, rows: 0, quotes: { found: 0, total: 0 }, items: [], error: reason });
      if (!json)
        io.out(`# web check file=${file} error="${reason.replace(/"/g, "'")}"`);
      continue;
    }
    const r = checkReport(text, savedPages(deps.env, file));
    reports.push({ file, open: r.open.length, brief: r.brief, rows: r.rows, quotes: r.quotes, items: r.open, error: null });
    if (!json)
      io.out(renderCheck(file, r));
  }
  const message = closingText(reports.flatMap((r) => r.items));
  if (json)
    io.out(JSON.stringify({ reports, message }));
  else if (message !== null)
    io.out(message);
  return reports.every((r) => r.error === null && r.open === 0) ? 0 : 1;
}
async function main(deps, argv, rawIo) {
  const redact = makeRedactor(deps);
  const io = { out: (s) => rawIo.out(redact(s)), err: (s) => rawIo.err(redact(s)) };
  const [sub, ...rest] = argv;
  try {
    switch (sub) {
      case "search":
        return await cmdSearch(deps, io, rest);
      case "fetch":
        return await cmdFetch(deps, io, rest);
      case "providers":
        return cmdProviders(deps, io, rest);
      case "check":
        return cmdCheck(deps, io, rest);
      default:
        throw new UsageError(sub === undefined ? "web: give a subcommand. Accepted: search fetch providers check" : `web: unknown subcommand "${sub}". Accepted: search fetch providers check`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(e.message);
      io.err(USAGE);
      return 2;
    }
    io.err(`web: internal error: ${e instanceof Error ? e.message : String(e)}`.split(`
`)[0]);
    return 1;
  }
}

// src/web/main.ts
function which(program) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir)
      continue;
    try {
      accessSync(join3(dir, program), constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}
var KEY_VARS2 = ["EXA_API_KEY", "TINYFISH_API_KEY", "FIRECRAWL_API_KEY"];
function childEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !KEY_VARS2.includes(k)));
}
function exec(program, args, timeoutMs, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: null, stdout: "", stderr: "", timedOut: true });
      return;
    }
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env: childEnv(process.env) });
    const onAbort = () => {
      timedOut = true;
      child.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => stdout += d.toString("utf8"));
    child.stderr.on("data", (d) => stderr += d.toString("utf8"));
    child.on("error", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code: null, stdout, stderr, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}
var deps = {
  http: fetch,
  env: process.env,
  which,
  exec,
  random: Math.random,
  now: Date.now,
  pid: process.pid,
  searchTimeoutMs: 30000,
  fetchTimeoutMs: 60000,
  urlTimeoutMs: 150000
};
var code = await main(deps, process.argv.slice(2), {
  out: (s) => process.stdout.write(`${s}
`),
  err: (s) => process.stderr.write(`${s}
`)
});
process.exitCode = code;
export {
  childEnv
};
