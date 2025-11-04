const Task = require("../models/task");
const User = require("../models/user");

function parseJSONParam(param) {
  if (param === undefined) return undefined;
  try {
    return JSON.parse(param);
  } catch (e) {
    return undefined;
  }
}

function buildQueryParams(req, options = {}) {
  const where = parseJSONParam(req.query.where) || {};
  const sort = parseJSONParam(req.query.sort) || undefined;
  const select = parseJSONParam(req.query.select) || undefined;
  const skip = req.query.skip ? parseInt(req.query.skip, 10) : undefined;
  let limit = req.query.limit ? parseInt(req.query.limit, 10) : undefined;
  if (options.defaultLimit && (limit === undefined || isNaN(limit))) {
    limit = options.defaultLimit;
  }
  const count = req.query.count === "true" || req.query.count === true;
  return { where, sort, select, skip, limit, count };
}

function ok(res, data, message = "OK", status = 200) {
  res.status(status).json({ message, data });
}

function fail(res, status, message, data = {}) {
  res.status(status).json({ message, data });
}

function fixDate(input) {
  if (input === undefined || input === null || input === "") return null;
  if (input instanceof Date) return input;
  if (typeof input === "number") return new Date(input);
  if (typeof input === "string") {
    const s = input.trim();
    if (/^\d+(?:\.\d+)?$/.test(s)) {
      return new Date(Number(s));
    }
    return new Date(s);
  }
  try {
    return new Date(input);
  } catch (e) {
    return null;
  }
}

module.exports = function (router) {
  router
    .route("/tasks")
    .get(async (req, res) => {
      const { where, sort, select, skip, limit, count } = buildQueryParams(req, {
        defaultLimit: 100,
      });
      try {
        if (count) {
          const c = await Task.countDocuments(where);
          return ok(res, c);
        }
        let query = Task.find(where);
        if (sort) query = query.sort(sort);
        if (select) query = query.select(select);
        if (!isNaN(skip)) query = query.skip(skip);
        if (!isNaN(limit)) query = query.limit(limit);
        const tasks = await query.exec();
        return ok(res, tasks);
      } catch (err) {
        return fail(res, 400, "Bad request. Check your query parameters.");
      }
    })
    .post(async (req, res) => {
      try {
        const { name, description, deadline, completed, assignedUser } = req.body || {};
        if (!name || !deadline) {
          return fail(res, 400, "Task must have a name and deadline.");
        }

        let assignedUserName = "unassigned";
        let assignedUserId = "";
        if (assignedUser && String(assignedUser).trim() !== "") {
          const user = await User.findById(assignedUser);
          if (!user) return fail(res, 400, "Assigned user not found.");
          assignedUserName = user.name;
          assignedUserId = user._id.toString();
        }

        const deadlineDate = fixDate(deadline);
        if (!deadlineDate || isNaN(deadlineDate.getTime())) {
          return fail(
            res,
            400,
            "Invalid deadline. Provide ISO string or milliseconds since epoch."
          );
        }

        const task = new Task({
          name: String(name).trim(),
          description: description ? String(description) : "",
          deadline: deadlineDate,
          completed: completed === true || completed === "true",
          assignedUser: assignedUserId,
          assignedUserName,
        });

        await task.save();

        if (assignedUserId && task.completed === false) {
          await User.updateOne(
            { _id: assignedUserId },
            { $addToSet: { pendingTasks: task._id.toString() } }
          );
        }

        return ok(res, task, "Task created", 201);
      } catch (err) {
        return fail(res, 500, "Server error while creating task.");
      }
    });

  router
    .route("/tasks/:id")
    .get(async (req, res) => {
      const { select } = buildQueryParams(req);
      try {
        let query = Task.findById(req.params.id);
        if (select) query = query.select(select);
        const task = await query.exec();
        if (!task) return fail(res, 404, "Task not found");
        return ok(res, task);
      } catch (err) {
        return fail(res, 400, "Invalid task id");
      }
    })
    .put(async (req, res) => {
      try {
        const existing = await Task.findById(req.params.id);
        if (!existing) return fail(res, 404, "Task not found");

        const { name, description, deadline, completed, assignedUser } = req.body || {};
        if (!name || !deadline) {
          return fail(res, 400, "Task must have a name and deadline.");
        }

        const prevAssigned = existing.assignedUser || "";
        const prevCompleted = !!existing.completed;

        let newAssignedId = "";
        let newAssignedUserName = "unassigned";
        if (assignedUser && String(assignedUser).trim() !== "") {
          const user = await User.findById(assignedUser);
          if (!user) return fail(res, 400, "Assigned user not found.");
          newAssignedId = user._id.toString();
          newAssignedUserName = user.name;
        }

        const deadlineDate = fixDate(deadline);
        if (!deadlineDate || isNaN(deadlineDate.getTime())) {
          return fail(
            res,
            400,
            "Invalid deadline. Provide ISO string or milliseconds since epoch."
          );
        }

        existing.name = String(name).trim();
        existing.description = description ? String(description) : "";
        existing.deadline = deadlineDate;
        existing.completed = completed === true || completed === "true";
        existing.assignedUser = newAssignedId;
        existing.assignedUserName = newAssignedUserName;

        await existing.save();

        const taskIdStr = existing._id.toString();

        const newCompleted = !!existing.completed;

        if (prevAssigned && prevAssigned !== newAssignedId && prevCompleted === false) {
          await User.updateOne({ _id: prevAssigned }, { $pull: { pendingTasks: taskIdStr } });
        }

        if (newAssignedId) {
          if (newCompleted === false) {
            await User.updateOne(
              { _id: newAssignedId },
              { $addToSet: { pendingTasks: taskIdStr } }
            );
          } else {
            await User.updateOne({ _id: newAssignedId }, { $pull: { pendingTasks: taskIdStr } });
          }
        }

        if (prevAssigned && prevAssigned === newAssignedId && prevCompleted !== newCompleted) {
          if (newCompleted) {
            await User.updateOne({ _id: newAssignedId }, { $pull: { pendingTasks: taskIdStr } });
          } else {
            await User.updateOne(
              { _id: newAssignedId },
              { $addToSet: { pendingTasks: taskIdStr } }
            );
          }
        }

        return ok(res, existing, "Task updated");
      } catch (err) {
        return fail(res, 500, "Server error while updating task.");
      }
    })
    .delete(async (req, res) => {
      try {
        const task = await Task.findById(req.params.id);
        if (!task) return fail(res, 404, "Task not found");

        const assignedUserId = task.assignedUser || "";
        const taskIdStr = task._id.toString();
        const wasPending = task.completed === false;

        await task.deleteOne();

        if (assignedUserId && wasPending) {
          await User.updateOne({ _id: assignedUserId }, { $pull: { pendingTasks: taskIdStr } });
        }

        return ok(res, {}, "Task deleted");
      } catch (err) {
        return fail(res, 500, "Server error while deleting task.");
      }
    });

  return router;
};
