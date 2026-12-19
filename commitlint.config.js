export default {
  extends: ['@commitlint/config-conventional'],
  // Conventional Commits asks for neither of these.
  rules: {
    'subject-case': [0],
    'body-max-line-length': [0],
  },
};
