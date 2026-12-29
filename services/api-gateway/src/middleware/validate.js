"use strict";
const { HttpError } = require("@logitrack/common");

/** Validate the body against a Joi schema and drop every field it does not name. */
const validate = (schema) => (req, _res, next) => {
  const { error, value } = schema.validate(req.body, { stripUnknown: true });
  if (error) return next(new HttpError(400, error.details[0].message));
  req.body = value;
  next();
};

module.exports = validate;
