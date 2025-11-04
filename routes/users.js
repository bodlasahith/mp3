const User = require("../models/user");
const Task = require("../models/task");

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

module.exports = function (router) {
  router
    .route("/users")
    .get(async (req, res) => {
      const { where, sort, select, skip, limit, count } = buildQueryParams(req);
      try {
        if (count) {
          const c = await User.countDocuments(where);
          return ok(res, c);
        }
        let query = User.find(where);
        if (sort) query = query.sort(sort);
        if (select) query = query.select(select);
        if (!isNaN(skip)) query = query.skip(skip);
        if (!isNaN(limit)) query = query.limit(limit);
        const users = await query.exec();
        return ok(res, users);
      } catch (err) {
        return fail(res, 400, "Bad request. Check your query parameters.");
      }
    })
    .post(async (req, res) => {
      try {
        const { name, email, pendingTasks } = req.body || {};
        if (!name || !email) {
          return fail(res, 400, "User must have a name and email.");
        }
        const user = new User({
          name: String(name).trim(),
          email: String(email).trim(),
          pendingTasks: Array.isArray(pendingTasks) ? pendingTasks : [],
        });
        await user.save();
        return ok(res, user, "User created", 201);
      } catch (err) {
        if (err && err.code === 11000) {
          return fail(res, 400, "A user with this email already exists.");
        }
        return fail(res, 500, "Server error while creating user.");
      }
    });

  router
    .route("/users/:id")
    .get(async (req, res) => {
      const { select } = buildQueryParams(req);
      try {
        let query = User.findById(req.params.id);
        if (select) query = query.select(select);
        const user = await query.exec();
        if (!user) return fail(res, 404, "User not found");
        return ok(res, user);
      } catch (err) {
        return fail(res, 400, "Invalid user id");
      }
    })
    .put(async (req, res) => {
      try {
        const { name, email, pendingTasks } = req.body || {};
        if (!name || !email) {
          return fail(res, 400, "User must have a name and email.");
        }

        const user = await User.findById(req.params.id);
        if (!user) return fail(res, 404, "User not found");

        user.name = String(name).trim();
        user.email = String(email).trim();
        const newPending = Array.isArray(pendingTasks)
          ? pendingTasks.map(String)
          : user.pendingTasks;
        user.pendingTasks = newPending;
        await user.save();

        await Task.updateMany(
          { assignedUser: user._id.toString(), completed: false, _id: { $nin: newPending } },
          { $set: { assignedUser: "", assignedUserName: "unassigned" } }
        );

        if (newPending && newPending.length > 0) {
          await Task.updateMany(
            { _id: { $in: newPending } },
            {
              $set: {
                assignedUser: user._id.toString(),
                assignedUserName: user.name,
                completed: false,
              },
            }
          );
        }

        return ok(res, user, "User updated");
      } catch (err) {
        if (err && err.code === 11000) {
          return fail(res, 400, "A user with this email already exists.");
        }
        return fail(res, 500, "Server error while updating user.");
      }
    })
    .delete(async (req, res) => {
      try {
        const user = await User.findById(req.params.id);
        if (!user) return fail(res, 404, "User not found");

        await Task.updateMany(
          { assignedUser: user._id.toString(), completed: false },
          { $set: { assignedUser: "", assignedUserName: "unassigned" } }
        );

        await user.deleteOne();
        return ok(res, {}, "User deleted");
      } catch (err) {
        return fail(res, 500, "Server error while deleting user.");
      }
    });

  return router;
};
